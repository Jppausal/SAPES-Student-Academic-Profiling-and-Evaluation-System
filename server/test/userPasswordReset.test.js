const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const AuditLog = require('../models/AuditLog');
const RolePermission = require('../models/RolePermission');
const Student = require('../models/Student');
const userRoutes = require('../routes/userRoutes');

const query = value => ({
  select() { return this; },
  lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
});

test('admin password reset writes and verifies the stored student password hash', async t => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'user-password-reset-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const student = {
    _id: '507f1f77bcf86cd799439011',
    username: '2401105814',
    institutionId: '2401105814',
    role: 'student',
    accountStatus: 'active',
    email: '2401105814@student.buksu.edu.ph',
    personalInformation: { firstName: 'Alex', lastName: 'Rivera' },
    save: async () => {}
  };
  let storedPasswordHash = await bcrypt.hash('old-password', 4);
  const passwordUpdate = t.mock.method(Student, 'updateOne', async (_filter, update) => {
    storedPasswordHash = update.$set.passwordHash;
    return { matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(Student, 'findById', () => query({ ...student, passwordHash: storedPasswordHash }));
  t.mock.method(RolePermission, 'findOne', () => query(null));
  t.mock.method(AuditLog, 'create', async () => ({}));

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    userId: '507f1f77bcf86cd799439012',
    role: 'admin'
  }, process.env.JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/users/${student._id}?role=student`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password: 'new-password' })
    }
  );

  assert.equal(response.status, 200);
  assert.equal(passwordUpdate.mock.callCount(), 1);
  assert.equal(await bcrypt.compare('new-password', storedPasswordHash), true);
  assert.equal(await bcrypt.compare('old-password', storedPasswordHash), false);
});
