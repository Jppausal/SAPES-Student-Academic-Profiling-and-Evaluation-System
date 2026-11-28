const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const AcademicRecord = require('../models/AcademicRecord');
const AuditLog = require('../models/AuditLog');
const RolePermission = require('../models/RolePermission');
const Student = require('../models/Student');
const studentRoutes = require('../routes/studentRoutes');

const query = value => ({
  select() { return this; },
  lean: async () => value
});

async function serveFacultyRequest(t, student) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-academic-record-edit-test';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  t.mock.method(RolePermission, 'findOne', () => query(null));
  const studentLookup = t.mock.method(Student, 'findOne', () => query(student));
  t.mock.method(AuditLog, 'create', async () => ({}));

  const app = express();
  app.use(express.json());
  app.use('/api/students', studentRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    userId: 'faculty-id',
    role: 'faculty',
    isVerifiedEnrollmentOfficer: true,
    departmentCode: 'IT'
  }, process.env.JWT_SECRET);

  return {
    server,
    studentLookup,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    }
  };
}

test('faculty can save academic records for their assigned department', async t => {
  const student = { _id: 'student-id', institutionId: '2021301234' };
  const recordUpdate = t.mock.method(AcademicRecord, 'findOneAndUpdate', async (filter, update) => ({
    _id: 'academic-record-id',
    academicYear: filter.academicYear,
    semester: filter.semester,
    subjects: update.$set.subjects
  }));
  const { server, headers, studentLookup } = await serveFacultyRequest(t, student);

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/students/2021301234/academic-records`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      academicYear: '2025-2026',
      semester: '1st Semester',
      subjects: [{
        subjectCode: 'IT301',
        subjectName: 'Database Management Systems',
        units: 3,
        grade: 1.5,
        isMajor: true,
        status: 'Completed'
      }]
    })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(studentLookup.mock.calls[0].arguments[0], {
    $and: [
      { institutionId: '2021301234' },
      { 'classification.program': 'Bachelor of Information Technology' }
    ]
  });
  assert.equal(recordUpdate.mock.callCount(), 1);
});

test('faculty cannot save academic records for students outside their department', async t => {
  const recordUpdate = t.mock.method(AcademicRecord, 'findOneAndUpdate', async () => ({}));
  const { server, headers } = await serveFacultyRequest(t, null);
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/students/2021301234/academic-records`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      academicYear: '2025-2026',
      semester: '1st Semester',
      subjects: []
    })
  });

  assert.equal(response.status, 404);
  assert.equal(recordUpdate.mock.callCount(), 0);
});
