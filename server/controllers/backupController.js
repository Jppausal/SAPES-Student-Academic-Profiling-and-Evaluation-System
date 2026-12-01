const express = require('express');
const fs = require('node:fs');
const authenticateToken = require('../middleware/authMiddleware');
const authorizeRoles = require('../middleware/roleMiddleware');
const AuditLog = require('../models/AuditLog');
const { getAccountModelName } = require('../utils/accountCollections');
const { recordAuditLog } = require('../utils/auditLogger');
const { parseDeviceInfo } = require('../utils/deviceInfo');
const {
  createDatabaseSnapshot,
  verifyAndExtractSnapshot,
  triggerEmergencyBackup,
  listSavedBackups,
  resolveSafeBackupPath,
  restoreDatabaseFromSnapshot
} = require('../utils/backupManager');

const router = express.Router();

router.use(authenticateToken, authorizeRoles('superadmin'));

/**
 * GET /api/backups
 * Lists local emergency/auto-saved backups and recent blocked injection alerts.
 */
router.get('/', async (_req, res) => {
  try {
    const backups = listSavedBackups();
    const [blockedInjectionCount, recentSecurityEvents] = await Promise.all([
      AuditLog.countDocuments({ action: 'INJECTION_ATTEMPT_BLOCKED' }).catch(() => 0),
      AuditLog.find({
        action: {
          $in: [
            'INJECTION_ATTEMPT_BLOCKED',
            'PASSWORD_BREACH_BLOCKED',
            'EMERGENCY_BACKUP_CREATED',
            'DATABASE_BACKUP_EXPORTED',
            'DATABASE_BACKUP_RESTORED'
          ]
        }
      })
        .sort({ timestamp: -1 })
        .limit(10)
        .lean()
        .catch(() => [])
    ]);

    return res.json({
      success: true,
      data: {
        backups,
        securitySummary: {
          blockedInjectionCount,
          recentSecurityEvents
        }
      }
    });
  } catch (error) {
    console.error('Error listing database backups:', error);
    return res.status(500).json({ success: false, message: 'Unable to load backup history.' });
  }
});

/**
 * POST /api/backups/exports
 * Exports a full checksummed (and optionally AES-256-GCM encrypted) JSON database snapshot.
 */
router.post('/exports', async (req, res) => {
  try {
    const { passphrase = '', saveLocalCopy = false, reason = 'Manual Superadmin export' } = req.body || {};

    const snapshot = await createDatabaseSnapshot({
      trigger: 'manual',
      reason: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Manual Superadmin export',
      createdBy: req.user,
      passphrase: typeof passphrase === 'string' ? passphrase : ''
    });

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `sapes-backup-${stamp}.json`;

    if (saveLocalCopy === true) {
      await triggerEmergencyBackup({
        trigger: 'manual',
        reason: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Manual Superadmin local snapshot',
        createdBy: req.user,
        force: true
      }).catch(() => {});
    }

    const deviceInfo = parseDeviceInfo(req);
    await recordAuditLog({
      userId: req.user.userId,
      userRole: req.user.role,
      userModel: getAccountModelName(req.user.role),
      action: 'DATABASE_BACKUP_EXPORTED',
      targetType: 'backup',
      details: {
        filename,
        checksum: snapshot.checksum,
        encrypted: snapshot.encrypted,
        collectionCounts: snapshot.collectionCounts,
        deviceInfo
      }
    });

    return res.json({
      success: true,
      data: {
        filename,
        snapshot
      }
    });
  } catch (error) {
    console.error('Error exporting database backup:', error);
    return res.status(500).json({ success: false, message: 'Unable to export database backup.' });
  }
});

/**
 * GET /api/backups/:filename/download
 * Streams a saved emergency backup file safely after path-traversal validation.
 */
router.get('/:filename/download', async (req, res) => {
  try {
    const filePath = resolveSafeBackupPath(req.params.filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Backup snapshot file not found.' });
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.filename}"`);
    return res.send(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message || 'Invalid backup download request.' });
  }
});

/**
 * POST /api/backups/verifications
 * Verifies integrity checksum (and optional decryption passphrase) of a backup file before restore.
 */
router.post('/verifications', async (req, res) => {
  try {
    const { snapshot, passphrase = '' } = req.body || {};
    const verified = verifyAndExtractSnapshot(snapshot, typeof passphrase === 'string' ? passphrase : '');
    return res.json({
      success: true,
      data: {
        valid: verified.valid,
        encrypted: verified.encrypted,
        createdAt: verified.createdAt,
        trigger: verified.trigger,
        database: verified.database,
        checksum: verified.checksum,
        collectionCounts: verified.collectionCounts,
        totalRecords: verified.totalRecords
      }
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Backup verification failed.'
    });
  }
});

/**
 * POST /api/backups/restores
 * Verifies checksum, creates a safety pre_restore backup, and restores collections.
 */
router.post('/restores', async (req, res) => {
  try {
    const { snapshot, passphrase = '' } = req.body || {};
    const result = await restoreDatabaseFromSnapshot(snapshot, {
      passphrase: typeof passphrase === 'string' ? passphrase : '',
      actor: req.user
    });

    const deviceInfo = parseDeviceInfo(req);
    await recordAuditLog({
      userId: req.user.userId,
      userRole: req.user.role,
      userModel: getAccountModelName(req.user.role),
      action: 'DATABASE_BACKUP_RESTORED',
      targetType: 'backup',
      details: {
        checksum: result.checksum,
        preRestoreBackup: result.preRestoreBackup,
        restoredCounts: result.restoredCounts,
        deviceInfo
      }
    });

    return res.json({
      success: true,
      message: 'Database restored successfully from verified backup snapshot.',
      data: result
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || 'Unable to restore database backup.'
    });
  }
});

module.exports = router;
