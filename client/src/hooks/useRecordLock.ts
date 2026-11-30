import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acquireRecordLock,
  ApiError,
  fetchRecordLockStatus,
  releaseRecordLockKeepalive,
  renewRecordLock,
  RecordLockStatus
} from '../lib/api';

interface UseRecordLockOptions {
  resourceType?: string;
  resourceId: string;
  autoAcquire?: boolean;
  leaseSeconds?: number;
  reason?: string;
  onLockTakenOver?: (previousHolderName: string | null) => void;
}

// Tracks pending StrictMode unmount releases so rapid unmount+remount cycles do not prematurely release locks
const pendingUnmountReleases = new Map<string, number>();

export function useRecordLock({
  resourceType = 'STUDENT',
  resourceId,
  autoAcquire = true,
  leaseSeconds = 120,
  reason = 'Faculty Evaluation in Progress',
  onLockTakenOver
}: UseRecordLockOptions) {
  const [lockStatus, setLockStatus] = useState<RecordLockStatus | null>(null);
  const [lockToken, setLockToken] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [takeoverNotice, setTakeoverNotice] = useState<string | null>(null);
  const [justReleasedBySave, setJustReleasedBySave] = useState(false);
  const [loading, setLoading] = useState(false);

  const lockTokenRef = useRef<string | null>(null);
  const isOwnerRef = useRef(false);
  const wasBlockedRef = useRef(false);
  const previousHolderRef = useRef<string | null>(null);
  const onTakeoverRef = useRef(onLockTakenOver);
  const acquireInFlightRef = useRef<Promise<boolean> | null>(null);

  lockTokenRef.current = lockToken;
  isOwnerRef.current = isOwner;
  onTakeoverRef.current = onLockTakenOver;

  const checkStatus = useCallback(async () => {
    if (!resourceId) return null;
    try {
      const status = await fetchRecordLockStatus(resourceType, resourceId);
      setLockStatus(status);
      if (status.isOwner && status.lockToken) {
        setLockToken(status.lockToken);
        setIsOwner(true);
        setConflictMessage(null);
      } else if (!status.isLocked) {
        setIsOwner(false);
        setLockToken(null);
        setConflictMessage(null);
      } else {
        setIsOwner(false);
        setLockToken(null);
        const holder = status.lockedBy?.fullName || status.lockedBy?.username || 'another user';
        previousHolderRef.current = holder;
        wasBlockedRef.current = true;
        setConflictMessage(
          `Currently locked by ${holder} (${status.remainingSeconds || 60}s lease). Waiting to automatically take over once they save or exit.`
        );
      }
      return status;
    } catch {
      return null;
    }
  }, [resourceType, resourceId]);

  const acquire = useCallback(async (mode: 'EXCLUSIVE' | 'SHARED' = 'EXCLUSIVE') => {
    if (!resourceId) return false;
    if (acquireInFlightRef.current) {
      return acquireInFlightRef.current;
    }

    const run = (async () => {
      setLoading(true);
      setJustReleasedBySave(false);
      try {
        const res = await acquireRecordLock(resourceType, resourceId, mode, leaseSeconds, reason);
        if (res.success && res.lockToken) {
          setLockToken(res.lockToken);
          setIsOwner(true);
          setConflictMessage(null);

          if (wasBlockedRef.current) {
            const prev = previousHolderRef.current;
            wasBlockedRef.current = false;
            previousHolderRef.current = null;
            setTakeoverNotice(
              prev
                ? `${prev} completed or exited the transaction. You now hold the exclusive lock and the record has been refreshed.`
                : 'Transaction lock acquired. The record has been refreshed with the latest data.'
            );
            onTakeoverRef.current?.(prev);
          }

          await checkStatus();
          return true;
        }

        if (res.status === 'CONFLICT' || res.code === 'CONCURRENCY_LOCK_CONFLICT') {
          const holder = res.conflict?.lockedBy?.fullName || res.conflict?.lockedBy?.username || 'another user';
          wasBlockedRef.current = true;
          previousHolderRef.current = holder;
          setIsOwner(false);
          setLockToken(null);
          setTakeoverNotice(null);
          setConflictMessage(
            `Currently locked by ${holder} (${res.conflict?.remainingSeconds || 60}s lease). Waiting to automatically take over once they save or exit.`
          );
          await checkStatus();
          return false;
        }
        return false;
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 423) {
          wasBlockedRef.current = true;
          setIsOwner(false);
          setLockToken(null);
          setConflictMessage(err.message);
          await checkStatus();
        } else {
          setIsOwner(false);
          setLockToken(null);
          setConflictMessage(
            err instanceof Error && err.message
              ? `Unable to acquire record lock: ${err.message}`
              : 'Unable to reach the lock server. Please try again.'
          );
        }
        return false;
      } finally {
        setLoading(false);
        acquireInFlightRef.current = null;
      }
    })();

    acquireInFlightRef.current = run;
    return run;
  }, [resourceType, resourceId, leaseSeconds, reason, checkStatus]);

  const notifyBackendLockReleased = useCallback(() => {
    lockTokenRef.current = null;
    isOwnerRef.current = false;
    setLockToken(null);
    setIsOwner(false);
    setTakeoverNotice(null);
    setJustReleasedBySave(true);
    void checkStatus();
  }, [checkStatus]);

  const release = useCallback(async () => {
    if (!resourceId) return;
    const token = lockTokenRef.current;
    lockTokenRef.current = null;
    isOwnerRef.current = false;
    wasBlockedRef.current = false;
    setLockToken(null);
    setIsOwner(false);
    setConflictMessage(null);
    releaseRecordLockKeepalive(resourceType, resourceId, token || undefined);
    await checkStatus();
  }, [resourceType, resourceId, checkStatus]);

  useEffect(() => {
    if (!resourceId) return;

    const key = `${resourceType}:${resourceId}`;
    const pendingTimer = pendingUnmountReleases.get(key);
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      pendingUnmountReleases.delete(key);
    }

    let active = true;
    wasBlockedRef.current = false;
    previousHolderRef.current = null;
    setTakeoverNotice(null);
    setJustReleasedBySave(false);

    const init = async () => {
      if (autoAcquire) {
        const acquired = await acquire('EXCLUSIVE');
        if (!acquired && active) {
          await checkStatus();
        }
      } else {
        await checkStatus();
      }
    };

    void init();

    const heartbeat = setInterval(() => {
      const currentToken = lockTokenRef.current;
      if (currentToken && isOwnerRef.current && resourceId) {
        renewRecordLock(resourceType, resourceId, currentToken, leaseSeconds).catch(() => {});
      }
    }, 45000);

    const takeoverPoll = setInterval(async () => {
      if (!active || !resourceId) return;
      if (isOwnerRef.current || !wasBlockedRef.current) return;
      const status = await checkStatus();
      if (!active) return;
      if (status && !status.isLocked) {
        await acquire('EXCLUSIVE');
      }
    }, 2500);

    const handleUnload = () => {
      if (resourceId && (lockTokenRef.current || wasBlockedRef.current)) {
        releaseRecordLockKeepalive(resourceType, resourceId, lockTokenRef.current || undefined);
      }
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      active = false;
      clearInterval(heartbeat);
      clearInterval(takeoverPoll);
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);

      const token = lockTokenRef.current;
      const wasBlocked = wasBlockedRef.current;
      if (resourceId && (token || wasBlocked)) {
        const timer = window.setTimeout(() => {
          pendingUnmountReleases.delete(key);
          releaseRecordLockKeepalive(resourceType, resourceId, token || undefined);
        }, 80);
        pendingUnmountReleases.set(key, timer);
      }
    };
  }, [resourceId, resourceType, autoAcquire, leaseSeconds, acquire, checkStatus]);

  const isLockedByOther = Boolean(lockStatus?.isLocked && !isOwner);

  return {
    lockStatus,
    lockToken,
    isOwner,
    isLockedByOther,
    conflictMessage,
    takeoverNotice,
    justReleasedBySave,
    loading,
    acquire,
    release,
    notifyBackendLockReleased,
    checkStatus
  };
}
