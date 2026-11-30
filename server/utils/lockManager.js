const crypto = require('node:crypto');
const mongoose = require('mongoose');
const RecordLock = require('../models/RecordLock');
const { getAccountModel } = require('./accountCollections');
const { recordAuditLog } = require('./auditLogger');
const { parseDeviceInfo } = require('./deviceInfo');

const DEFAULT_LEASE_SECONDS = 120; // 2 minutes default lease
const MAX_LEASE_SECONDS = 600;     // 10 minutes maximum lease

// Per-resource in-process mutex to serialize concurrent lock requests (e.g. StrictMode double-mounts)
const resourceMutexes = new Map();

function withResourceMutex(key, fn) {
  const prev = resourceMutexes.get(key) || Promise.resolve();
  let resolveNext;
  const next = new Promise((resolve) => {
    resolveNext = resolve;
  });
  resourceMutexes.set(key, next);

  return prev.then(fn, fn).finally(() => {
    resolveNext();
    if (resourceMutexes.get(key) === next) {
      resourceMutexes.delete(key);
    }
  });
}

function isLockStorageActive() {
  if (mongoose.connection && mongoose.connection.readyState === 1) {
    return true;
  }
  if (RecordLock.find && (RecordLock.find.mock || RecordLock.findOne?.mock)) {
    return true;
  }
  return false;
}

/**
 * Resolves a human-readable full name for a user (firstName + lastName, or DB lookup fallback).
 */
async function resolveUserFullName(user) {
  if (!user) return '';
  if (typeof user.fullName === 'string' && user.fullName.trim()) {
    return user.fullName.trim();
  }
  const combined = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (combined) return combined;

  if (mongoose.connection && mongoose.connection.readyState === 1 && user.userId && user.role) {
    try {
      const AccountModel = getAccountModel(user.role);
      if (AccountModel) {
        const account = await AccountModel.findById(user.userId)
          .select('firstName lastName personalInformation.firstName personalInformation.lastName username')
          .lean();
        const dbName = [
          account?.firstName || account?.personalInformation?.firstName,
          account?.lastName || account?.personalInformation?.lastName
        ].filter(Boolean).join(' ').trim();
        if (dbName) return dbName;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return user.username || user.institutionId || '';
}

function getAccountModelName(role) {
  switch (role) {
    case 'superadmin':
      return 'SuperAdminUser';
    case 'admin':
      return 'AdminUser';
    case 'faculty':
      return 'FacultyUser';
    case 'student':
      return 'Student';
    default:
      return 'System';
  }
}

/**
 * Checks the lock compatibility matrix between an existing lock mode and a requested lock mode.
 *
 * Matrix:
 *                 Requested SHARED (S)    Requested EXCLUSIVE (X)
 * Existing None         GRANT                    GRANT
 * Existing SHARED       GRANT                    CONFLICT
 * Existing EXCLUSIVE    CONFLICT                 CONFLICT
 */
function isLockCompatible(existingMode, requestedMode) {
  if (!existingMode) return true;
  if (existingMode === 'SHARED' && requestedMode === 'SHARED') return true;
  return false;
}

/**
 * Cleans expired locks for a given resource.
 */
async function clearExpiredLocks(resourceType, resourceId) {
  if (!isLockStorageActive()) return;
  try {
    const now = new Date();
    await RecordLock.deleteMany({
      resourceType,
      resourceId,
      expiresAt: { $lte: now }
    });
  } catch {
    // Non-fatal
  }
}

function isActivelyLocked(lockDoc) {
  return Boolean(lockDoc && lockDoc.lockState !== 'RELEASED' && lockDoc.lockedBy?.userId);
}

/**
 * Acquires a shared or exclusive lock on a resource (Strict 2PL Growing Phase).
 */
async function acquireLock(params, retryCount = 0) {
  const {
    resourceType = 'STUDENT',
    resourceId,
    lockMode = 'EXCLUSIVE',
    user,
    durationSeconds = DEFAULT_LEASE_SECONDS,
    reason = 'Transaction in progress',
    transactionId = crypto.randomUUID(),
    req = null
  } = params;

  if (!resourceId) {
    throw new Error('resourceId is required to acquire a record lock');
  }
  if (!user || !user.userId) {
    throw new Error('Authenticated user is required to acquire a record lock');
  }
  if (!isLockStorageActive()) {
    return {
      success: false,
      status: 'SERVICE_UNAVAILABLE',
      message: 'Lock storage is currently unavailable'
    };
  }

  const mutexKey = `${resourceType}:${resourceId}`;
  return withResourceMutex(mutexKey, async () => {
    const normalizedDuration = Math.min(
      Math.max(Number(durationSeconds) || DEFAULT_LEASE_SECONDS, 10),
      MAX_LEASE_SECONDS
    );
    const now = new Date();
    const expiresAt = new Date(now.getTime() + normalizedDuration * 1000);

    // 1. Remove expired locks first
    await clearExpiredLocks(resourceType, resourceId);

    // 2. Fetch existing documents for this resource
    const docs = await RecordLock.find({
      resourceType,
      resourceId,
      expiresAt: { $gt: now }
    }).lean();

    const userIdStr = String(user.userId);
    const fullName = await resolveUserFullName(user);
    const username = user.username || user.institutionId || 'user';
    const role = user.role || 'user';

    const activeLocks = docs.filter(isActivelyLocked);
    const releasedSlot = lockMode === 'EXCLUSIVE'
      ? docs.find((d) => d.lockState === 'RELEASED' && d.lockMode === 'EXCLUSIVE')
      : null;

    // 3. Evaluate compatibility matrix against active locks
    for (const existing of activeLocks) {
      const existingUserIdStr = String(existing.lockedBy?.userId || '');
      const isSameUser = existingUserIdStr === userIdStr;

      // Same user already holds an EXCLUSIVE lock -> extend lease without resetting accessedAt
      if (isSameUser && existing.lockMode === 'EXCLUSIVE' && lockMode === 'EXCLUSIVE') {
        await RecordLock.updateOne(
          { _id: existing._id },
          {
            $set: {
              expiresAt,
              reason: reason || existing.reason,
              lockedBy: {
                ...existing.lockedBy,
                fullName: fullName || existing.lockedBy?.fullName || ''
              }
            }
          }
        );

        return {
          success: true,
          isRenewed: true,
          lockToken: existing.lockToken,
          transactionId: existing.transactionId,
          lockMode: 'EXCLUSIVE',
          resourceType,
          resourceId,
          lockedBy: {
            userId: user.userId,
            username,
            role,
            fullName,
            accessedAt: existing.lockedBy?.accessedAt || existing.acquiredAt
          },
          acquiredAt: existing.acquiredAt,
          expiresAt,
          remainingSeconds: normalizedDuration
        };
      }

      // Different user requesting an incompatible mode -> record in waitingUsers & transactions on THIS single document
      if (!isSameUser) {
        const compatible = isLockCompatible(existing.lockMode, lockMode);
        if (!compatible) {
          const remainingSeconds = Math.max(1, Math.ceil((new Date(existing.expiresAt).getTime() - now.getTime()) / 1000));
          const holderDisplay = `${existing.lockedBy?.fullName || existing.lockedBy?.username || 'Another user'} (${existing.lockedBy?.username || 'user'})`;

          const existingQueue = Array.isArray(existing.waitingUsers) ? existing.waitingUsers : [];
          const existingWaiting = existingQueue.find((w) => String(w.userId) === userIdStr);
          const alreadyWaiting = Boolean(existingWaiting);

          const updatedQueue = alreadyWaiting
            ? existingQueue
            : [
                ...existingQueue,
                {
                  userId: user.userId,
                  username,
                  fullName,
                  role,
                  status: 'BLOCKED_WAITING',
                  lockedOutBy: holderDisplay,
                  requestedAt: now
                }
              ];

          const existingTransactions = Array.isArray(existing.transactions) ? existing.transactions : [];
          const hasBlockedTx = existingTransactions.some(
            (tx) => String(tx.userId) === userIdStr && tx.lockStatus === 'BLOCKED_LOCKED'
          );

          const updatedTransactions = hasBlockedTx
            ? existingTransactions
            : [
                ...existingTransactions,
                {
                  order: existingTransactions.length + 1,
                  transactionId,
                  userId: user.userId,
                  username,
                  fullName,
                  role,
                  lockStatus: 'BLOCKED_LOCKED',
                  lockedBy: holderDisplay,
                  accessedAt: now,
                  releasedAt: null,
                  takenOverAt: null
                }
              ];

          // Only write to MongoDB when the 2nd user is first recorded (preserves exact initial timestamp)
          if (!alreadyWaiting || !hasBlockedTx) {
            try {
              await RecordLock.updateOne(
                { _id: existing._id },
                { $set: { waitingUsers: updatedQueue, transactions: updatedTransactions } }
              );
            } catch {
              // Non-fatal
            }

            const deviceInfo = req ? parseDeviceInfo(req) : null;
            recordAuditLog({
              userId: user.userId,
              userRole: role,
              userModel: getAccountModelName(user.role),
              action: 'LOCK_CONFLICT',
              targetType: resourceType.toLowerCase(),
              targetId: resourceId,
              details: {
                resourceType,
                resourceId,
                requestedMode: lockMode,
                heldMode: existing.lockMode,
                heldBy: existing.lockedBy?.fullName || existing.lockedBy?.username || 'Another user',
                heldByRole: existing.lockedBy?.role,
                waitingUser: fullName || username,
                remainingSeconds,
                deviceInfo
              }
            }).catch(() => {});
          }

          return {
            success: false,
            status: 'CONFLICT',
            code: 'CONCURRENCY_LOCK_CONFLICT',
            message: `Record ${resourceId} is currently locked by ${existing.lockedBy?.fullName || existing.lockedBy?.username} (${existing.lockMode} lock). Please wait ${remainingSeconds}s.`,
            conflict: {
              resourceType,
              resourceId,
              lockMode: existing.lockMode,
              lockedBy: existing.lockedBy,
              waitingUsers: updatedQueue,
              transactions: updatedTransactions,
              acquiredAt: existing.acquiredAt,
              expiresAt: existing.expiresAt,
              remainingSeconds,
              reason: existing.reason
            }
          };
        }
      }
    }

    // 4. Compatible!
    const lockToken = crypto.randomUUID();
    const exclusiveKey = lockMode === 'EXCLUSIVE' ? `${resourceType}:${resourceId}` : undefined;

    // 4a. If a RELEASED handover document exists for this resource, update it IN-PLACE
    if (releasedSlot) {
      const remainingQueue = (releasedSlot.waitingUsers || []).filter(
        (w) => String(w.userId) !== userIdStr
      );
      const existingTxList = Array.isArray(releasedSlot.transactions) ? [...releasedSlot.transactions] : [];
      let blockedIdx = -1;
      for (let i = existingTxList.length - 1; i >= 0; i--) {
        if (String(existingTxList[i].userId) === userIdStr && existingTxList[i].lockStatus === 'BLOCKED_LOCKED') {
          blockedIdx = i;
          break;
        }
      }

      const originalAccessTime = blockedIdx >= 0 ? existingTxList[blockedIdx].accessedAt : now;
      if (blockedIdx >= 0) {
        existingTxList[blockedIdx] = {
          ...existingTxList[blockedIdx],
          lockStatus: 'TAKEN_OVER_LOCK_OWNER',
          lockedBy: null,
          takenOverAt: now
        };
      } else {
        existingTxList.push({
          order: existingTxList.length + 1,
          transactionId,
          userId: user.userId,
          username,
          fullName,
          role,
          lockStatus: 'GRANTED_LOCK_OWNER',
          lockedBy: null,
          accessedAt: now,
          releasedAt: null,
          takenOverAt: null
        });
      }

      await RecordLock.updateOne(
        { _id: releasedSlot._id },
        {
          $set: {
            lockState: 'LOCKED',
            exclusiveKey,
            lockedBy: {
              userId: user.userId,
              username,
              role,
              fullName,
              accessedAt: originalAccessTime
            },
            waitingUsers: remainingQueue,
            transactions: existingTxList,
            transactionId,
            lockToken,
            reason,
            acquiredAt: now,
            expiresAt
          }
        }
      );

      const deviceInfo = req ? parseDeviceInfo(req) : null;
      recordAuditLog({
        userId: user.userId,
        userRole: role,
        userModel: getAccountModelName(user.role),
        action: 'RECORD_LOCKED',
        targetType: resourceType.toLowerCase(),
        targetId: resourceId,
        details: {
          resourceType,
          resourceId,
          lockMode,
          lockToken,
          transactionId,
          lockedByName: fullName,
          takenOver: blockedIdx >= 0,
          leaseSeconds: normalizedDuration,
          reason,
          deviceInfo
        }
      }).catch(() => {});

      return {
        success: true,
        isRenewed: false,
        lockToken,
        transactionId,
        lockMode,
        resourceType,
        resourceId,
        lockedBy: {
          userId: user.userId,
          username,
          role,
          fullName,
          accessedAt: originalAccessTime
        },
        acquiredAt: now,
        expiresAt,
        remainingSeconds: normalizedDuration
      };
    }

    // 4b. Otherwise create a single new RecordLock document
    const initialTransactions = [
      {
        order: 1,
        transactionId,
        userId: user.userId,
        username,
        fullName,
        role,
        lockStatus: 'GRANTED_LOCK_OWNER',
        lockedBy: null,
        accessedAt: now,
        releasedAt: null,
        takenOverAt: null
      }
    ];

    try {
      const lockDoc = await RecordLock.create({
        resourceType,
        resourceId,
        ...(exclusiveKey ? { exclusiveKey } : {}),
        lockMode,
        lockState: 'LOCKED',
        lockedBy: {
          userId: user.userId,
          username,
          role,
          fullName,
          accessedAt: now
        },
        waitingUsers: [],
        transactions: initialTransactions,
        transactionId,
        lockToken,
        reason,
        acquiredAt: now,
        expiresAt
      });

      const deviceInfo = req ? parseDeviceInfo(req) : null;
      recordAuditLog({
        userId: user.userId,
        userRole: role,
        userModel: getAccountModelName(user.role),
        action: 'RECORD_LOCKED',
        targetType: resourceType.toLowerCase(),
        targetId: resourceId,
        details: {
          resourceType,
          resourceId,
          lockMode,
          lockToken,
          transactionId,
          lockedByName: fullName,
          leaseSeconds: normalizedDuration,
          reason,
          deviceInfo
        }
      }).catch(() => {});

      return {
        success: true,
        isRenewed: false,
        lockToken,
        transactionId,
        lockMode,
        resourceType,
        resourceId,
        lockedBy: {
          userId: user.userId,
          username,
          role,
          fullName,
          accessedAt: now
        },
        acquiredAt: lockDoc.acquiredAt,
        expiresAt: lockDoc.expiresAt,
        remainingSeconds: normalizedDuration
      };
    } catch (createErr) {
      // Multi-process duplicate-key race safeguard: retry once against the winning single doc
      if (createErr?.code === 11000 && retryCount < 1) {
        return acquireLock(params, retryCount + 1);
      }
      throw createErr;
    }
  });
}

/**
 * Releases a record lock (Strict 2PL Shrinking Phase / Commit).
 * If other users are waiting in waitingUsers, keeps the single document in RELEASED state
 * briefly (30s) so their takeover updates the exact same document in-place with full history.
 */
async function releaseLock(params) {
  const {
    resourceType = 'STUDENT',
    resourceId,
    lockToken,
    user,
    force = false,
    req = null
  } = params;

  if (!resourceId) return { success: false, message: 'resourceId is required' };
  if (!isLockStorageActive()) return { success: true, message: 'No active lock storage' };

  const mutexKey = `${resourceType}:${resourceId}`;
  return withResourceMutex(mutexKey, async () => {
    const query = { resourceType, resourceId, lockState: { $ne: 'RELEASED' } };
    if (lockToken) {
      query.lockToken = lockToken;
    } else if (!force && user?.userId) {
      query['lockedBy.userId'] = user.userId;
    }

    const lock = await RecordLock.findOne(query).lean();
    if (!lock) {
      // Exiting user may have been in waitingUsers rather than holding the lock
      if (user?.userId && RecordLock.updateMany) {
        try {
          await RecordLock.updateMany(
            { resourceType, resourceId },
            { $pull: { waitingUsers: { userId: user.userId } } }
          );
        } catch {
          // Non-fatal
        }
      }
      return { success: true, lockReleased: false, message: 'No active lock to release' };
    }

    // Authorization check (only owner or admin force release)
    const isOwner = String(lock.lockedBy?.userId) === String(user?.userId);
    const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
    if (!isOwner && !isAdmin && !force) {
      return { success: false, message: 'Unauthorized: You do not hold this lock' };
    }

    const now = new Date();
    const waitingUsers = Array.isArray(lock.waitingUsers) ? lock.waitingUsers : [];

    if (waitingUsers.length > 0 && RecordLock.updateOne) {
      // Preserve the single document for seamless in-place takeover by waiting user
      const updatedTransactions = (Array.isArray(lock.transactions) ? lock.transactions : []).map((tx) => {
        if (
          String(tx.userId) === String(lock.lockedBy?.userId)
          && (tx.lockStatus === 'GRANTED_LOCK_OWNER' || tx.lockStatus === 'TAKEN_OVER_LOCK_OWNER')
        ) {
          return { ...tx, lockStatus: 'COMMITTED_RELEASED', releasedAt: now };
        }
        return tx;
      });

      await RecordLock.updateOne(
        { _id: lock._id },
        {
          $set: {
            lockState: 'RELEASED',
            lockedBy: { userId: null, username: '', role: '', fullName: '', accessedAt: null },
            transactions: updatedTransactions,
            expiresAt: new Date(now.getTime() + 30 * 1000)
          }
        }
      );
    } else {
      await RecordLock.deleteOne({ _id: lock._id });
    }

    const deviceInfo = req ? parseDeviceInfo(req) : null;
    recordAuditLog({
      userId: user?.userId || null,
      userRole: user?.role || 'system',
      userModel: getAccountModelName(user?.role),
      action: 'RECORD_UNLOCKED',
      targetType: resourceType.toLowerCase(),
      targetId: resourceId,
      details: {
        resourceType,
        resourceId,
        lockMode: lock.lockMode,
        lockToken: lock.lockToken,
        releasedBy: user?.username || 'user',
        forced: !isOwner && (isAdmin || force),
        deviceInfo
      }
    }).catch(() => {});

    return { success: true, lockReleased: true, message: 'Lock released successfully' };
  });
}

/**
 * Releases all locks held by a specific user (e.g., on logout) and clears them from wait queues.
 */
async function releaseAllUserLocks(userId, userRole = 'faculty', req = null) {
  if (!userId || !isLockStorageActive()) return { releasedCount: 0 };
  try {
    const ownedLocks = await RecordLock.find({
      'lockedBy.userId': userId,
      lockState: { $ne: 'RELEASED' }
    }).lean();

    for (const lock of ownedLocks) {
      await releaseLock({
        resourceType: lock.resourceType,
        resourceId: lock.resourceId,
        lockToken: lock.lockToken,
        user: { userId, role: userRole, username: lock.lockedBy?.username },
        req
      });
    }

    if (RecordLock.updateMany) {
      await RecordLock.updateMany(
        { 'waitingUsers.userId': userId },
        { $pull: { waitingUsers: { userId } } }
      );
    }
    return { releasedCount: ownedLocks.length };
  } catch {
    return { releasedCount: 0 };
  }
}

/**
 * Checks the lock status of a resource.
 */
async function checkLockStatus(resourceType, resourceId, user = null) {
  if (!isLockStorageActive()) {
    return {
      isLocked: false,
      lockMode: null,
      lockedBy: null,
      waitingUsers: [],
      waitingCount: 0,
      transactions: [],
      isOwner: false,
      isWaiting: false,
      remainingSeconds: 0
    };
  }
  await clearExpiredLocks(resourceType, resourceId);
  const now = new Date();

  const docs = await RecordLock.find({
    resourceType,
    resourceId,
    expiresAt: { $gt: now }
  }).lean();

  const locks = (docs || []).filter(isActivelyLocked);

  if (locks.length === 0) {
    return {
      isLocked: false,
      lockMode: null,
      lockedBy: null,
      waitingUsers: [],
      waitingCount: 0,
      transactions: docs?.[0]?.transactions || [],
      isOwner: false,
      isWaiting: false,
      remainingSeconds: 0
    };
  }

  // Find most restrictive lock (EXCLUSIVE takes precedence)
  const exclusiveLock = locks.find((l) => l.lockMode === 'EXCLUSIVE') || locks[0];
  const userIdStr = String(user?.userId || '');
  const isOwner = Boolean(userIdStr && String(exclusiveLock.lockedBy?.userId) === userIdStr);
  const waitingUsers = Array.isArray(exclusiveLock.waitingUsers) ? exclusiveLock.waitingUsers : [];
  const isWaiting = Boolean(userIdStr && waitingUsers.some((w) => String(w.userId) === userIdStr));
  const remainingSeconds = Math.max(1, Math.ceil((new Date(exclusiveLock.expiresAt).getTime() - now.getTime()) / 1000));

  return {
    isLocked: true,
    lockMode: exclusiveLock.lockMode,
    lockedBy: exclusiveLock.lockedBy,
    waitingUsers,
    waitingCount: waitingUsers.length,
    transactions: Array.isArray(exclusiveLock.transactions) ? exclusiveLock.transactions : [],
    isOwner,
    isWaiting,
    lockToken: isOwner ? exclusiveLock.lockToken : undefined,
    transactionId: exclusiveLock.transactionId,
    acquiredAt: exclusiveLock.acquiredAt,
    expiresAt: exclusiveLock.expiresAt,
    remainingSeconds,
    reason: exclusiveLock.reason,
    activeLockCount: locks.length
  };
}

/**
 * Renews / heartbeats an active lock lease.
 */
async function renewLock(params) {
  const { resourceType = 'STUDENT', resourceId, lockToken, durationSeconds = DEFAULT_LEASE_SECONDS } = params;
  if (!lockToken) return { success: false, message: 'lockToken is required' };
  if (!isLockStorageActive()) return { success: false, message: 'Lock storage is currently unavailable' };

  const now = new Date();
  const normalizedDuration = Math.min(Math.max(Number(durationSeconds) || DEFAULT_LEASE_SECONDS, 10), MAX_LEASE_SECONDS);
  const expiresAt = new Date(now.getTime() + normalizedDuration * 1000);

  const updated = await RecordLock.findOneAndUpdate(
    { resourceType, resourceId, lockToken, lockState: { $ne: 'RELEASED' }, expiresAt: { $gt: now } },
    { $set: { expiresAt } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    return { success: false, message: 'Lock not found or has expired' };
  }

  return {
    success: true,
    expiresAt,
    remainingSeconds: normalizedDuration
  };
}

/**
 * Middleware or helper to verify that a write transaction does not violate an active lock.
 * If locked by another user, returns HTTP 423 Locked.
 */
async function verifyLockForWrite(resourceType, resourceId, user, providedLockToken = null) {
  if (!isLockStorageActive()) {
    return { allowed: true };
  }
  const status = await checkLockStatus(resourceType, resourceId, user);
  if (!status.isLocked) {
    return { allowed: true };
  }

  // If user is owner and lockToken matches (or session matches), allow
  if (status.isOwner) {
    if (!providedLockToken || providedLockToken === status.lockToken) {
      return { allowed: true, lockToken: status.lockToken };
    }
  }

  // If locked by someone else or token mismatch, reject
  return {
    allowed: false,
    status: 423,
    code: 'CONCURRENCY_LOCK_CONFLICT',
    message: `Record ${resourceId} is currently locked by ${status.lockedBy?.fullName || status.lockedBy?.username} for ${status.reason || 'editing'}. Lock expires in ${status.remainingSeconds}s.`,
    conflict: status
  };
}

module.exports = {
  isLockCompatible,
  acquireLock,
  releaseLock,
  releaseAllUserLocks,
  checkLockStatus,
  renewLock,
  verifyLockForWrite,
  DEFAULT_LEASE_SECONDS
};
