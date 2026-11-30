const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const express = require('express');
const jwt = require('jsonwebtoken');
const AdminUser = require('../models/AdminUser');
const FacultyUser = require('../models/FacultyUser');
const Student = require('../models/Student');
const SuperAdminUser = require('../models/SuperAdminUser');
const SessionToken = require('../models/SessionToken');
const RolePermission = require('../models/RolePermission');
const AuditLog = require('../models/AuditLog');
const SystemSettings = require('../models/SystemSettings');

const query = value => {
  const result = Promise.resolve(value);
  result.select = () => result;
  result.lean = async () => value;
  return result;
};

async function fixture(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'role-collection-test-only';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const admin = {
    _id: '507f1f77bcf86cd799439010',
    username: 'test.admin',
    role: 'admin',
    accountStatus: 'active',
    save: async () => {}
  };
  t.mock.method(SystemSettings, 'findById', () => ({ lean: async () => null }));
  const faculty = {
    _id: '507f1f77bcf86cd799439011',
    username: 'test.faculty',
    role: 'faculty',
    accountStatus: 'active',
    save: async () => {}
  };
  const student = {
    _id: '507f1f77bcf86cd799439012',
    username: '9900000101',
    institutionId: '9900000101',
    role: 'student',
    accountStatus: 'active',
    personalInformation: { firstName: 'Alex', middleName: 'Keep', lastName: 'Rivera', suffix: 'Jr.' },
    save: async () => {}
  };
  const duplicateStudentId = '2401109999';
  const duplicateStudent = {
    _id: '507f1f77bcf86cd799439013',
    username: duplicateStudentId,
    institutionId: duplicateStudentId,
    role: 'student'
  };
  const accounts = [admin, faculty, student];
  for (const [role, Model] of Object.entries({
    admin: AdminUser,
    faculty: FacultyUser,
    student: Student,
    superadmin: SuperAdminUser
  })) {
    t.mock.method(Model, 'findById', id => query(
      accounts.find(account => account.role === role && account._id === String(id)) || null
    ));
    if (role !== 'student') t.mock.method(Model, 'findOne', () => query(null));
  }
  t.mock.method(Student, 'findOne', filter => {
    if (filter.institutionId === student.institutionId) return query(student);
    if (filter.$or?.some(condition =>
      Object.entries(condition).every(([key, value]) => student[key] === value)
    )) return query(student);
    if (filter.$or?.some(condition => Object.values(condition).includes(duplicateStudentId))) {
      return query(duplicateStudent);
    }
    return query(null);
  });
  t.mock.method(SessionToken, 'findOne', () => query({ _id: 'session' }));
  const revokedSessions = t.mock.method(SessionToken, 'updateMany', async () => ({}));
  t.mock.method(RolePermission, 'findOne', () => query(null));
  const audits = [];
  t.mock.method(AuditLog, 'create', async event => { audits.push(event); return event; });

  const app = express();
  app.use(express.json());
  app.use('/users', require('../routes/userRoutes'));
  app.use('/students', require('../routes/studentRoutes'));
  app.use('/auth', require('../routes/authRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const token = jwt.sign({ tokenType: 'access', userId: admin._id, role: 'admin', jti: 'test-session' }, process.env.JWT_SECRET);
  const put = (path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { admin, faculty, student, put, server, revokedSessions, audits };
}

test('account status changes target the selected role collection only', async t => {
  const { admin, faculty, student, put, revokedSessions } = await fixture(t);
  const profileBefore = JSON.stringify(student.personalInformation);

  assert.equal((await put(`/users/${faculty._id}/statuses?role=faculty`, { accountStatus: 'inactive' })).status, 200);
  assert.equal(faculty.accountStatus, 'inactive');
  assert.equal(student.accountStatus, 'active');

  assert.equal((await put(`/users/${student._id}/statuses?role=student`, { accountStatus: 'suspended' })).status, 200);
  assert.equal(student.accountStatus, 'suspended');
  assert.equal(JSON.stringify(student.personalInformation), profileBefore);

  assert.equal((await put(`/users/${admin._id}/statuses?role=admin`, { accountStatus: 'inactive' })).status, 403);
  assert.equal(admin.accountStatus, 'active');
  assert.equal(revokedSessions.mock.callCount(), 0);
});

test('admin student profile changes update the account/profile document in student users', async t => {
  const { student, put, audits } = await fixture(t);
  const response = await put(`/students/${student.institutionId}`, {
    personalInformation: { firstName: 'Renamed', middleName: 'Middle', suffix: 'III' }
  });

  assert.equal(response.status, 200);
  assert.equal(student.personalInformation.firstName, 'Renamed');
  assert.equal(student.personalInformation.lastName, 'Rivera');
  assert.equal(student.personalInformation.middleName, 'Middle');
  assert.equal(student.personalInformation.suffix, 'III');
  assert.equal(Object.hasOwn(student, 'userId'), false);
  assert.equal(audits[0].action, 'UPDATE_STUDENT_PROFILE');
});

test('admin can change a student ID and the linked username and institutional email stay synchronized', async t => {
  const { student, put } = await fixture(t);
  const newStudentId = '2401105814';
  const response = await put(`/users/${student._id}?role=student`, {
    username: newStudentId,
    studentNumber: newStudentId,
    email: `${newStudentId}@student.buksu.edu.ph`
  });

  assert.equal(response.status, 200);
  assert.equal(student.institutionId, newStudentId);
  assert.equal(student.username, newStudentId);
  assert.equal(student.email, `${newStudentId}@student.buksu.edu.ph`);
  assert.equal(student.contactInformation.institutionalEmail, student.email);
  const { user } = (await response.json()).data;
  assert.equal(user.studentNumber, newStudentId);
  assert.equal(user.username, newStudentId);
  assert.equal(user.email, student.email);
});

test('admin student ID updates reject IDs that are not 10 digits', async t => {
  const { student, put } = await fixture(t);
  const response = await put(`/users/${student._id}?role=student`, {
    username: '12345',
    studentNumber: '12345',
    email: '12345@student.buksu.edu.ph'
  });

  assert.equal(response.status, 400);
  assert.equal(student.institutionId, '9900000101');
  assert.equal(student.username, '9900000101');
});

test('admin student ID updates reject an ID already assigned to another student', async t => {
  const { student, put } = await fixture(t);
  const duplicateStudentId = '2401109999';
  const response = await put(`/users/${student._id}?role=student`, {
    username: duplicateStudentId,
    studentNumber: duplicateStudentId,
    email: `${duplicateStudentId}@student.buksu.edu.ph`
  });

  assert.equal(response.status, 409);
  assert.equal(student.institutionId, '9900000101');
  assert.equal(student.username, '9900000101');
});

test('admin student password reset persists a usable password for the next login', async t => {
  const { student, put, server } = await fixture(t);
  const previousPassword = 'OldStudentPass1';
  const newPassword = 'NewStudentPass2';
  student.email = `${student.institutionId}@student.buksu.edu.ph`;
  student.passwordHash = await bcrypt.hash(previousPassword, 4);
  t.mock.method(Student, 'updateOne', async (filter, update) => {
    assert.equal(String(filter._id), student._id);
    Object.assign(student, update.$set);
    return { matchedCount: 1 };
  });

  const updateResponse = await put(`/users/${student._id}?role=student`, {
    password: newPassword
  });
  assert.equal(updateResponse.status, 200);
  assert.notEqual(student.passwordHash, newPassword);
  assert.equal(await bcrypt.compare(newPassword, student.passwordHash), true);

  const loginResponse = await fetch(`http://127.0.0.1:${server.address().port}/auth/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: student.username, password: newPassword })
  });
  assert.equal(loginResponse.status, 200);
  assert.equal((await loginResponse.json()).user.role, 'student');

  const oldPasswordResponse = await fetch(`http://127.0.0.1:${server.address().port}/auth/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: student.username, password: previousPassword })
  });
  assert.equal(oldPasswordResponse.status, 401);
});
