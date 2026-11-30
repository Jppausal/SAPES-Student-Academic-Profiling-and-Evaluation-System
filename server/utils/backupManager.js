const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const AdminUser = require('../models/AdminUser');
const SuperAdminUser = require('../models/SuperAdminUser');
const FacultyUser = require('../models/FacultyUser');
const Student = require('../models/Student');
const AcademicRecord = require('../models/AcademicRecord');
const AcademicPeriodSettings = require('../models/AcademicPeriodSettings');
const CourseEvaluation = require('../models/CourseEvaluation');
const FacultyEvaluation = require('../models/FacultyEvaluation');
const StudentStatusHistory = require('../models/StudentStatusHistory');
const Department = require('../models/Department');
const RolePermission = require('../models/RolePermission');
const SystemSettings = require('../models/SystemSettings');
const AuditLog = require('../models/AuditLog');
const { recordAuditLog } = require('./auditLogger');

const BACKUP_DIR = path.resolve(__dirname, '../backups');
const MAX_LOCAL_BACKUPS = 15;
const THREAT_BACKUP_COOLDOWN_MS = 5 * 60 * 1000;

let lastThreatBackupAt = 0;

// Ordered collections for consistent export and dependency-safe restore
const BACKUP_COLLECTIONS = [
  { key: 'departments', model: Department },
  { key: 'role_permissions', model: RolePermission },
  { key: 'academic_period_settings', model: AcademicPeriodSettings },
  { key: 'system_settings', model: SystemSettings },
  { key: 'superadmin_users', model: SuperAdminUser },
  { key: 'admin_users', model: AdminUser },
  { key: 'faculty_users', model: FacultyUser },
  { key: 'students', model: Student },
  { key: 'academic_records', model: AcademicRecord },
  { key: 'course_evaluations', model: CourseEvaluation },
  { key: 'faculty_evaluations', model: FacultyEvaluation },
  { key: 'student_status_history', model: StudentStatusHistory },
  { key: 'audit_logs', model: AuditLog }
];

function computeCollectionsChecksum(collectionsObj) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(collectionsObj))
    .digest('hex');
}

function encryptCollectionsPayload(collectionsObj, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(collectionsObj);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryption: {
      algorithm: 'aes-256-gcm',
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64')
    },
    encryptedPayload: encrypted.toString('base64')
  };
}

function decryptCollectionsPayload(snapshot, passphrase) {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('A passphrase is required to decrypt this encrypted backup.');
  }
  const enc = snapshot?.encryption;
  if (!enc || !enc.salt || !enc.iv || !enc.authTag || !snapshot.encryptedPayload) {
    throw new Error('Backup encryption metadata is incomplete or corrupted.');
  }
  const salt = Buffer.from(enc.salt, 'base64');
  const iv = Buffer.from(enc.iv, 'base64');
  const authTag = Buffer.from(enc.authTag, 'base64');
  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(snapshot.encryptedPayload, 'base64')),
      decipher.final()
    ]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    throw new Error('Unable to decrypt backup: incorrect passphrase or corrupted file.');
  }
}

function ensureBackupDir(dir = BACKUP_DIR) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function rotateBackupFiles(dir = BACKUP_DIR, maxFiles = MAX_LOCAL_BACKUPS) {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const fullPath = path.join(dir, name);
        return { name, fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of files.slice(maxFiles)) {
      fs.unlinkSync(stale.fullPath);
    }
  } catch {
    // Non-fatal rotation error
  }
}

function resolveSafeBackupPath(filename, dir = BACKUP_DIR) {
  if (!filename || typeof filename !== 'string' || !/^[a-zA-Z0-9._-]+\.json$/.test(filename)) {
    throw new Error('Invalid backup filename.');
  }
  const resolvedDir = path.resolve(dir);
  const targetPath = path.resolve(resolvedDir, filename);
  if (!targetPath.startsWith(resolvedDir + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  return targetPath;
}

/**
 * Generates a full checksummed (and optionally AES-256-GCM encrypted) JSON snapshot of SAPES.
 */
async function createDatabaseSnapshot({
  trigger = 'manual',
  reason = 'Manual Superadmin export',
  createdBy = null,
  passphrase = '',
  collectionsOverride = null
} = {}) {
  const collections = {};
  const collectionCounts = {};

  if (collectionsOverride) {
    for (const { key } of BACKUP_COLLECTIONS) {
      const rows = Array.isArray(collectionsOverride[key]) ? collectionsOverride[key] : [];
      collections[key] = rows;
      collectionCounts[key] = rows.length;
    }
  } else {
    for (const { key, model } of BACKUP_COLLECTIONS) {
      const rows = await model.find({}).lean();
      collections[key] = rows;
      collectionCounts[key] = rows.length;
    }
  }

  const checksum = computeCollectionsChecksum(collections);
  const createdAt = new Date().toISOString();
  const baseSnapshot = {
    schemaVersion: '1.0',
    application: 'SAPES',
    database: mongoose.connection?.name || 'sapes_dev',
    createdAt,
    trigger,
    reason,
    createdBy: createdBy
      ? {
          userId: String(createdBy.userId || createdBy.id || ''),
          username: createdBy.username || '',
          role: createdBy.role || ''
        }
      : { userId: '', username: 'system', role: 'system' },
    collectionCounts,
    checksumAlgorithm: 'sha256',
    checksum
  };

  if (passphrase && typeof passphrase === 'string' && passphrase.trim()) {
    const encrypted = encryptCollectionsPayload(collections, passphrase.trim());
    return {
      ...baseSnapshot,
      encrypted: true,
      ...encrypted
    };
  }

  return {
    ...baseSnapshot,
    encrypted: false,
    collections
  };
}

/**
 * Verifies integrity checksum (and decrypts if encrypted) of an uploaded/loaded snapshot.
 */
function verifyAndExtractSnapshot(snapshot, passphrase = '') {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.application !== 'SAPES') {
    throw new Error('Invalid SAPES backup file format.');
  }
  if (!snapshot.checksum || typeof snapshot.checksum !== 'string') {
    throw new Error('Backup integrity checksum is missing.');
  }

  const collections = snapshot.encrypted
    ? decryptCollectionsPayload(snapshot, passphrase)
    : snapshot.collections;

  if (!collections || typeof collections !== 'object' || Array.isArray(collections)) {
    throw new Error('Backup collections payload is missing or invalid.');
  }

  const expectedChecksum = computeCollectionsChecksum(collections);
  if (expectedChecksum !== snapshot.checksum) {
    throw new Error('Backup integrity check failed: SHA-256 checksum mismatch (file may be corrupted or tampered with).');
  }

  const verifiedCounts = {};
  let totalRecords = 0;
  for (const { key } of BACKUP_COLLECTIONS) {
    const count = Array.isArray(collections[key]) ? collections[key].length : 0;
    verifiedCounts[key] = count;
    totalRecords += count;
  }

  return {
    valid: true,
    encrypted: Boolean(snapshot.encrypted),
    createdAt: snapshot.createdAt,
    trigger: snapshot.trigger || 'manual',
    database: snapshot.database || 'sapes_dev',
    checksum: snapshot.checksum,
    collectionCounts: verifiedCounts,
    totalRecords,
    collections
  };
}

/**
 * Writes an emergency backup snapshot to local rotated storage when a threat or failure occurs.
 */
async function triggerEmergencyBackup({
  trigger = 'threat_detected',
  reason = 'Security event detected',
  createdBy = null,
  force = false,
  backupDir = BACKUP_DIR
} = {}) {
  const now = Date.now();
  if (!force && now - lastThreatBackupAt < THREAT_BACKUP_COOLDOWN_MS) {
    return { skipped: true, reason: 'Cooldown active' };
  }

  const dbReady = mongoose.connection?.readyState === 1;
  if (!dbReady) {
    return { skipped: true, reason: 'Database not connected' };
  }

  lastThreatBackupAt = now;
  const snapshot = await createDatabaseSnapshot({
    trigger,
    reason,
    createdBy,
    passphrase: process.env.BACKUP_ENCRYPTION_KEY || ''
  });

  const dir = ensureBackupDir(backupDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeTrigger = String(trigger).replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `sapes-backup-${safeTrigger}-${stamp}.json`;
  const targetPath = path.join(dir, filename);

  fs.writeFileSync(targetPath, JSON.stringify(snapshot, null, 2), 'utf8');
  rotateBackupFiles(dir, MAX_LOCAL_BACKUPS);

  await recordAuditLog({
    userId: createdBy?.userId || null,
    userRole: createdBy?.role || 'system',
    userModel: 'System',
    action: 'EMERGENCY_BACKUP_CREATED',
    targetType: 'backup',
    details: {
      filename,
      trigger,
      reason,
      checksum: snapshot.checksum,
      encrypted: snapshot.encrypted,
      collectionCounts: snapshot.collectionCounts
    }
  });

  return {
    skipped: false,
    filename,
    path: targetPath,
    checksum: snapshot.checksum,
    createdAt: snapshot.createdAt,
    collectionCounts: snapshot.collectionCounts
  };
}

/**
 * Lists local emergency/auto-saved backups in server/backups/.
 */
function listSavedBackups(backupDir = BACKUP_DIR) {
  if (!fs.existsSync(backupDir)) return [];

  return fs
    .readdirSync(backupDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const fullPath = path.join(backupDir, name);
      const stat = fs.statSync(fullPath);
      let meta = {};
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        meta = {
          createdAt: parsed.createdAt || stat.mtime.toISOString(),
          trigger: parsed.trigger || 'unknown',
          reason: parsed.reason || '',
          encrypted: Boolean(parsed.encrypted),
          checksum: parsed.checksum || '',
          collectionCounts: parsed.collectionCounts || {}
        };
      } catch {
        meta = { createdAt: stat.mtime.toISOString(), trigger: 'corrupted' };
      }

      return {
        filename: name,
        sizeBytes: stat.size,
        ...meta
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Restores all collections from a verified snapshot.
 * Automatically creates a safety pre_restore backup before overwriting collections.
 */
async function restoreDatabaseFromSnapshot(snapshot, { passphrase = '', actor = null, backupDir = BACKUP_DIR } = {}) {
  const verified = verifyAndExtractSnapshot(snapshot, passphrase);

  let preRestoreBackup = null;
  if (mongoose.connection?.readyState === 1) {
    preRestoreBackup = await triggerEmergencyBackup({
      trigger: 'pre_restore',
      reason: 'Safety snapshot before database restore',
      createdBy: actor,
      force: true,
      backupDir
    });
  }

  const restoredCounts = {};
  for (const { key, model } of BACKUP_COLLECTIONS) {
    const docs = Array.isArray(verified.collections[key]) ? verified.collections[key] : [];
    await model.deleteMany({});
    if (docs.length > 0) {
      await model.insertMany(docs, { ordered: false });
    }
    restoredCounts[key] = docs.length;
  }

  return {
    success: true,
    restoredCounts,
    preRestoreBackup: preRestoreBackup?.filename || null,
    checksum: verified.checksum
  };
}

function resetEmergencyBackupCooldown() {
  lastThreatBackupAt = 0;
}

module.exports = {
  BACKUP_DIR,
  BACKUP_COLLECTIONS,
  computeCollectionsChecksum,
  createDatabaseSnapshot,
  verifyAndExtractSnapshot,
  triggerEmergencyBackup,
  listSavedBackups,
  resolveSafeBackupPath,
  restoreDatabaseFromSnapshot,
  resetEmergencyBackupCooldown
};
