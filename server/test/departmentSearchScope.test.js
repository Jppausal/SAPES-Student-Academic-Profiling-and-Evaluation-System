const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const AcademicRecord = require('../models/AcademicRecord');
const FacultyEvaluation = require('../models/FacultyEvaluation');
const FacultyUser = require('../models/FacultyUser');
const RolePermission = require('../models/RolePermission');
const SessionToken = require('../models/SessionToken');
const Student = require('../models/Student');
const studentRoutes = require('../routes/studentRoutes');

const queryResult = (value) => ({
  select() { return this; },
  lean: async () => value
});

test('student search suggestions are limited to a regular faculty member department', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'department-search-scope-test-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  t.mock.method(FacultyUser, 'findById', () => queryResult({
    username: '2345678901',
    role: 'faculty',
    accountStatus: 'active',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }));
  t.mock.method(SessionToken, 'findOne', () => queryResult({ _id: 'session-id' }));
  t.mock.method(RolePermission, 'findOne', () => queryResult(null));

  let studentFilter;
  t.mock.method(Student, 'find', (filter) => {
    studentFilter = filter;
    return {
      sort() { return this; },
      limit() { return this; },
      lean: async () => [{
        institutionId: '2021301234',
        username: 'jamie.student',
        personalInformation: { firstName: 'Jamie', lastName: 'Student' }
      }]
    };
  });

  const app = express();
  app.use('/api/students', studentRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    jti: 'department-search-session',
    userId: 'faculty-document-id',
    role: 'faculty',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }, process.env.JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/students/student-results?q=Jamie`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(studentFilter.$and[1], {
    'classification.program': 'Bachelor of Information Technology'
  });
  const payload = await response.json();
  assert.deepEqual(payload.data.students.map((student) => student.institutionId), ['2021301234']);
});

test('executive analytics includes only students and records from a regular faculty department', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-analytics-scope-test-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const program = 'Bachelor of Information Technology';
  const studentIds = ['it-student-id'];
  t.mock.method(FacultyUser, 'findById', () => queryResult({
    username: 'faculty-it',
    role: 'faculty',
    accountStatus: 'active',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }));
  t.mock.method(SessionToken, 'findOne', () => queryResult({ _id: 'analytics-session-id' }));
  t.mock.method(RolePermission, 'findOne', () => queryResult(null));
  t.mock.method(Student, 'distinct', (field, filter) => {
    assert.equal(field, '_id');
    assert.deepEqual(filter, { 'classification.program': program });
    return Promise.resolve(studentIds);
  });
  t.mock.method(Student, 'countDocuments', (filter) => {
    assert.equal(filter['classification.program'], program);
    return Promise.resolve(filter['classification.isIP'] ? 0 : 1);
  });
  t.mock.method(Student, 'aggregate', (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: { 'classification.program': program } });
    return Promise.resolve([]);
  });
  t.mock.method(FacultyEvaluation, 'find', (filter) => {
    assert.deepEqual(filter, { studentId: { $in: studentIds } });
    return { lean: async () => [] };
  });
  t.mock.method(AcademicRecord, 'aggregate', (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: { studentId: { $in: studentIds } } });
    return Promise.resolve([]);
  });

  const app = express();
  app.use('/api/students', studentRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    jti: 'faculty-analytics-scope-session',
    userId: 'faculty-document-id',
    role: 'faculty',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }, process.env.JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/students/executive-analytics`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.metrics.totalStudents, 1);
});

test('enrollment summary lists only the signed-in faculty department', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-enrollment-summary-scope-test-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const program = 'Bachelor of Information Technology';
  const filter = {
    accountStatus: 'active',
    'classification.program': { $in: [program] }
  };
  t.mock.method(FacultyUser, 'findById', () => queryResult({
    username: 'faculty-it',
    role: 'faculty',
    accountStatus: 'active',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }));
  t.mock.method(SessionToken, 'findOne', () => queryResult({ _id: 'enrollment-summary-session-id' }));
  t.mock.method(RolePermission, 'findOne', () => queryResult(null));
  t.mock.method(Student, 'aggregate', (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: filter });
    return Promise.resolve([]);
  });
  t.mock.method(Student, 'find', (query) => {
    assert.deepEqual(query, {
      ...filter,
      enrollmentStatus: { $in: ['not_enrolled', 'processing'] }
    });
    return {
      sort() { return this; },
      lean: async () => []
    };
  });
  t.mock.method(Student, 'countDocuments', (query) => {
    assert.deepEqual(query, filter);
    return Promise.resolve(3);
  });

  const app = express();
  app.use('/api/students', studentRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    jti: 'faculty-enrollment-summary-scope-session',
    userId: 'faculty-document-id',
    role: 'faculty',
    department: 'Information Technology',
    isVerifiedEnrollmentOfficer: false
  }, process.env.JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/students/courses/enrollment-summary`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.data.programs, [{ program, count: 0 }]);
  assert.equal(payload.data.totalActiveStudents, 3);
});
