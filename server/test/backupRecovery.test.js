const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const AuditLog = require('../models/AuditLog');
const AdminUser = require('../models/AdminUser');
const SuperAdminUser = require('../models/SuperAdminUser');
const Student = require('../models/Student');
const {
  BACKUP_COLLECTIONS,
  createDatabaseSnapshot,
  verifyAndExtractSnapshot,
  resolveSafeBackupPath,
  restoreDatabaseFromSnapshot
} = require('../utils/backupManager');

test('createDatabaseSnapshot + verifyAndExtractSnapshot verifies SHA-256 and detects tampering', async () => {
  const mockData = {
    students: [{ _id: 's1', institutionId: '2021301234', firstName: 'Jane' }],
    faculty_users: [{ _id: 'f1', username: '2345678901', role: 'faculty' }]
  };

  const snapshot = await createDatabaseSnapshot({
    trigger: 'manual',
    reason: 'Unit test backup',
    collectionsOverride: mockData
  });

  assert.equal(snapshot.application, 'SAPES');
  assert.equal(snapshot.encrypted, false);
  assert.equal(snapshot.collectionCounts.students, 1);
  assert.ok(snapshot.checksum);

  // Valid verification
  const verified = verifyAndExtractSnapshot(snapshot);
  assert.equal(verified.valid, true);
  assert.equal(verified.totalRecords, 2);
  assert.equal(verified.collections.students[0].institutionId, '2021301234');

  // Tampered payload rejected
  const tampered = structuredClone(snapshot);
  tampered.collections.students[0].firstName = 'Hacked';
  assert.throws(() => verifyAndExtractSnapshot(tampered), /checksum mismatch/i);
});

test('AES-256-GCM encrypted backup decrypts only with the matching passphrase', async () => {
  const snapshot = await createDatabaseSnapshot({
    trigger: 'threat_detected',
    reason: 'Injection alert',
    passphrase: 'Strong-IAS-Backup-Key!',
    collectionsOverride: {
      students: [{ institutionId: '2021301234' }]
    }
  });

  assert.equal(snapshot.encrypted, true);
  assert.equal(snapshot.collections, undefined);
  assert.ok(snapshot.encryptedPayload);

  // Wrong passphrase fails
  assert.throws(
    () => verifyAndExtractSnapshot(snapshot, 'wrong-passphrase'),
    /incorrect passphrase|decrypt/i
  );

  // Missing passphrase fails
  assert.throws(
    () => verifyAndExtractSnapshot(snapshot, ''),
    /passphrase is required/i
  );

  // Correct passphrase succeeds and validates SHA-256
  const verified = verifyAndExtractSnapshot(snapshot, 'Strong-IAS-Backup-Key!');
  assert.equal(verified.valid, true);
  assert.equal(verified.collections.students[0].institutionId, '2021301234');
});

test('resolveSafeBackupPath blocks path traversal and non-JSON filenames', () => {
  assert.throws(() => resolveSafeBackupPath('../.env'), /Invalid backup filename/);
  assert.throws(() => resolveSafeBackupPath('..\\..\\server.js'), /Invalid backup filename/);
  assert.throws(() => resolveSafeBackupPath('backup.txt'), /Invalid backup filename/);

  const safe = resolveSafeBackupPath('sapes-backup-2026.json');
  assert.ok(safe.endsWith(path.join('backups', 'sapes-backup-2026.json')));
});

test('restoreDatabaseFromSnapshot verifies checksum before writing collections', async (t) => {
  for (const { model } of BACKUP_COLLECTIONS) {
    t.mock.method(model, 'deleteMany', async () => ({ deletedCount: 0 }));
    t.mock.method(model, 'insertMany', async (docs) => docs);
  }

  const snapshot = await createDatabaseSnapshot({
    trigger: 'manual',
    collectionsOverride: {
      students: [{ institutionId: '2021301234' }],
      departments: [{ code: 'IT', name: 'Information Technology', program: 'BSIT' }]
    }
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sapes-backup-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const restored = await restoreDatabaseFromSnapshot(snapshot, { backupDir: tmpDir });
  assert.equal(restored.success, true);
  assert.equal(restored.restoredCounts.students, 1);
  assert.equal(restored.restoredCounts.departments, 1);
});

test('Backup endpoints restrict access strictly to superadmin and export valid snapshots', async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'backup-test-secret';
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  const superId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  t.mock.method(SuperAdminUser, 'findById', () => ({
    select: () => ({
      lean: async () => ({ _id: superId, username: 'super', role: 'superadmin', accountStatus: 'active' })
    }),
    lean: async () => ({ _id: superId, username: 'super', role: 'superadmin', accountStatus: 'active' })
  }));
  t.mock.method(AdminUser, 'findById', () => ({
    select: () => ({
      lean: async () => ({ _id: adminId, username: 'admin', role: 'admin', accountStatus: 'active' })
    }),
    lean: async () => ({ _id: adminId, username: 'admin', role: 'admin', accountStatus: 'active' })
  }));
  t.mock.method(AuditLog, 'create', async (doc) => doc);
  t.mock.method(AuditLog, 'countDocuments', async () => 2);
  t.mock.method(AuditLog, 'find', () => ({
    sort: () => ({ limit: () => ({ lean: async () => [] }) }),
    lean: async () => []
  }));
  for (const { model } of BACKUP_COLLECTIONS) {
    if (model !== AuditLog) {
      t.mock.method(model, 'find', () => ({
        lean: async () => (model === Student ? [{ institutionId: '2021301234' }] : [])
      }));
    }
  }

  const app = express();
  app.use(express.json());
  app.use('/api/backups', require('../routes/backupRoutes'));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const superToken = jwt.sign(
    { tokenType: 'access', userId: String(superId), role: 'superadmin', username: 'super' },
    process.env.JWT_SECRET
  );
  const adminToken = jwt.sign(
    { tokenType: 'access', userId: String(adminId), role: 'admin', username: 'admin' },
    process.env.JWT_SECRET
  );

  // Admin cannot export backups (403)
  const adminForbidden = await fetch(`${baseUrl}/api/backups/exports`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(adminForbidden.status, 403);

  // Superadmin exports full database snapshot
  const exportRes = await fetch(`${baseUrl}/api/backups/exports`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase: 'demo-key-123' })
  });
  assert.equal(exportRes.status, 200);
  const exportPayload = await exportRes.json();
  assert.equal(exportPayload.success, true);
  assert.equal(exportPayload.data.snapshot.encrypted, true);
  assert.equal(exportPayload.data.snapshot.collectionCounts.students, 1);

  // Verify endpoint confirms checksum
  const verifyRes = await fetch(`${baseUrl}/api/backups/verifications`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ snapshot: exportPayload.data.snapshot, passphrase: 'demo-key-123' })
  });
  assert.equal(verifyRes.status, 200);
  const verifyPayload = await verifyRes.json();
  assert.equal(verifyPayload.data.valid, true);
  assert.equal(verifyPayload.data.totalRecords, 1);
});
