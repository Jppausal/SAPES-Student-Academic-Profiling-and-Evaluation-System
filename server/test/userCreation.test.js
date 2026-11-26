const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const AdminUser = require('../models/AdminUser');
const FacultyUser = require('../models/FacultyUser');
const Student = require('../models/Student');
const SuperAdminUser = require('../models/SuperAdminUser');
const AuditLog = require('../models/AuditLog');
const SessionToken = require('../models/SessionToken');
const RolePermission = require('../models/RolePermission');
const userRoutes = require('../routes/userRoutes');

const accountModels = { admin: AdminUser, faculty: FacultyUser, student: Student, superadmin: SuperAdminUser };
const query = value => {
  const result = Promise.resolve(value);
  result.select = () => result;
  result.lean = async () => value;
  return result;
};

async function fixture(t, actorRole = 'admin') {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'role-account-creation-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const actors = {
    admin: { _id: '507f1f77bcf86cd799439010', username: 'authorized.admin', role: 'admin', accountStatus: 'active' },
    superadmin: { _id: '507f1f77bcf86cd799439030', username: 'authorized.superadmin', role: 'superadmin', accountStatus: 'active' },
    faculty: { _id: '507f1f77bcf86cd799439020', username: 'authorized.faculty', role: 'faculty', accountStatus: 'active' }
  };
  const created = { admin: [], faculty: [], student: [], superadmin: [] };
  for (const [role, Model] of Object.entries(accountModels)) {
    t.mock.method(Model, 'findById', id => query(
      role === actorRole && actors[actorRole]?._id === String(id) ? actors[actorRole] : null
    ));
    t.mock.method(Model, 'findOne', () => query(null));
    t.mock.method(Model, 'countDocuments', async filter => created[role].filter(account =>
      Object.entries(filter || {}).every(([field, value]) => account[field] === value)
    ).length);
    t.mock.method(Model, 'find', filter => query(created[role].filter(account =>
      Object.entries(filter || {}).every(([field, value]) => account[field] === value)
    )));
    t.mock.method(Model, 'create', async data => {
      const account = {
        _id: `created-${role}-${created[role].length + 1}`,
        createdAt: new Date(),
        ...data
      };
      created[role].push(account);
      return account;
    });
    t.mock.method(Model, 'deleteOne', async () => ({ deletedCount: 1 }));
  }
  t.mock.method(SessionToken, 'findOne', () => query({ _id: 'session-id' }));
  t.mock.method(RolePermission, 'findOne', () => query(null));
  const auditLogs = [];
  t.mock.method(AuditLog, 'create', async event => { auditLogs.push(event); return event; });

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const actor = actors[actorRole];
  const token = jwt.sign({
    tokenType: 'access',
    jti: 'session-jti',
    userId: actor._id,
    role: actorRole,
    username: actor.username
  }, process.env.JWT_SECRET);
  const endpoint = `http://127.0.0.1:${server.address().port}/api/users`;
  const createAccount = body => fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const listAccounts = queryString => fetch(`${endpoint}${queryString || '?limit=100'}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  return { created, auditLogs, endpoint, createAccount, listAccounts };
}

test('admins create and list operational accounts but cannot see administrator accounts', async t => {
  const { created, auditLogs, createAccount, listAccounts } = await fixture(t);

  const studentResponse = await createAccount({
    password: 'temporary-password',
    role: 'student',
    firstName: 'Alex',
    lastName: 'Rivera',
    accountStatus: 'inactive',
    email: '  2401105814@STUDENT.BUKSU.EDU.PH  '
  });
  assert.equal(studentResponse.status, 201);
  assert.equal(created.student[0].username, '2401105814');
  assert.equal(created.student[0].institutionId, '2401105814');
  assert.equal(created.student[0].email, '2401105814@student.buksu.edu.ph');
  assert.equal(created.student[0].accountStatus, 'inactive');
  assert.equal(created.student[0].contactInformation.institutionalEmail, created.student[0].email);
  assert.deepEqual(created.student[0].personalInformation, { firstName: 'Alex', lastName: 'Rivera' });
  assert.equal(Object.hasOwn(created.student[0], 'userId'), false);

  const facultyResponse = await createAccount({
    username: 'faculty.test',
    password: 'temporary-password',
    role: 'faculty',
    firstName: 'Faculty',
    lastName: 'Member',
    email: 'faculty.test@faculty.buksu.edu.ph',
    employeeId: 'FAC-001',
    accountStatus: 'inactive'
  });
  assert.equal(facultyResponse.status, 201);
  assert.equal(created.faculty[0].accountStatus, 'inactive');

  const adminResponse = await createAccount({
    username: 'registrar.test',
    password: 'temporary-password',
    role: 'admin',
    firstName: 'Registrar',
    lastName: 'Administrator',
    email: 'registrar.test@buksu.edu.ph'
  });
  assert.equal(adminResponse.status, 403);
  assert.deepEqual(
    Object.fromEntries(Object.entries(created).map(([role, accounts]) => [role, accounts.length])),
    { admin: 0, faculty: 1, student: 1, superadmin: 0 }
  );
  assert.equal(auditLogs.length, 2);
  assert.ok(auditLogs.every(event => event.action === 'USER_CREATED'));
  const listResponse = await listAccounts();
  assert.equal(listResponse.status, 200);
  const listedUsers = (await listResponse.json()).data.users;
  assert.deepEqual(listedUsers.map(user => user.role).sort(), ['faculty', 'student']);
  assert.equal((await listAccounts('?role=admin&limit=100')).status, 403);
  assert.equal((await listAccounts('?role=superadmin&limit=100')).status, 403);
});

test('Superadmins create and list administrator and superadmin accounts separately', async t => {
  const { created, auditLogs, createAccount, listAccounts } = await fixture(t, 'superadmin');
  const adminResponse = await createAccount({
    username: 'registrar.test',
    password: 'temporary-password',
    role: 'admin',
    firstName: 'Registrar',
    lastName: 'Administrator',
    email: 'registrar.test@buksu.edu.ph'
  });
  assert.equal(adminResponse.status, 201);
  assert.equal(created.admin.length, 1);
  assert.equal(created.admin[0].role, 'admin');

  const superadminResponse = await createAccount({
    username: 'second.superadmin',
    password: 'temporary-password-12',
    role: 'superadmin',
    firstName: 'Second',
    lastName: 'Superadmin',
    email: 'second@superadmin.buksu.edu.ph'
  });
  assert.equal(superadminResponse.status, 201);
  assert.equal(created.superadmin.length, 1);
  assert.equal(created.superadmin[0].role, 'superadmin');
  assert.equal(auditLogs[1].userModel, 'SuperAdminUser');

  const listResponse = await listAccounts();
  assert.equal(listResponse.status, 200);
  assert.deepEqual(
    (await listResponse.json()).data.users.map(user => user.role).sort(),
    ['admin', 'superadmin']
  );
  const superadminListResponse = await listAccounts('?role=superadmin&limit=100');
  assert.equal(superadminListResponse.status, 200);
  assert.deepEqual((await superadminListResponse.json()).data.users.map(user => user.role), ['superadmin']);
  const adminListResponse = await listAccounts('?role=admin&limit=100');
  assert.equal(adminListResponse.status, 200);
  assert.deepEqual((await adminListResponse.json()).data.users.map(user => user.role), ['admin']);
  const shortPasswordResponse = await createAccount({
    username: 'short-password.superadmin',
    password: 'shortpass',
    role: 'superadmin',
    firstName: 'Short',
    lastName: 'Password',
    email: 'short.password@superadmin.buksu.edu.ph'
  });
  assert.equal(shortPasswordResponse.status, 400);

  const studentResponse = await createAccount({
    password: 'temporary-password',
    role: 'student',
    firstName: 'Test',
    lastName: 'Student',
    email: '2401105814@student.buksu.edu.ph'
  });
  assert.equal(studentResponse.status, 403);
  assert.equal(created.student.length, 0);
  assert.equal(auditLogs.length, 2);
});

test('audit logs accept SuperAdminUser as an actor model', async () => {
  const auditLog = new AuditLog({
    userId: '507f1f77bcf86cd799439030',
    userRole: 'superadmin',
    userModel: 'SuperAdminUser',
    action: 'USER_CREATED',
    targetType: 'user'
  });

  await auditLog.validate();
});

test('account creation rejects anonymous callers, mismatched student IDs, and faculty callers', async t => {
  const adminFixture = await fixture(t);
  const anonymousResponse = await fetch(adminFixture.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(anonymousResponse.status, 401);

  const mismatchResponse = await adminFixture.createAccount({
    password: 'temporary-password',
    role: 'student',
    firstName: 'Test',
    lastName: 'Student',
    studentNumber: '2401109999',
    email: '2401105814@student.buksu.edu.ph'
  });
  assert.equal(mismatchResponse.status, 400);
  assert.match((await mismatchResponse.json()).message, /must match/);

  const facultyFixture = await fixture(t, 'faculty');
  const forbiddenResponse = await facultyFixture.createAccount({
    username: 'unauthorized.creator',
    password: 'temporary-password',
    role: 'faculty',
    firstName: 'Unauthorized',
    lastName: 'Creator',
    email: 'unauthorized.creator@faculty.buksu.edu.ph'
  });
  assert.equal(forbiddenResponse.status, 403);
});
