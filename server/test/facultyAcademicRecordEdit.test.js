const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const AcademicRecord = require('../models/AcademicRecord');
const AuditLog = require('../models/AuditLog');
const RolePermission = require('../models/RolePermission');
const Student = require('../models/Student');
const StudentStatusHistory = require('../models/StudentStatusHistory');
const studentRoutes = require('../routes/studentRoutes');

const query = value => ({
  select() { return this; },
  lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
});

async function serveFacultyRequest(t, student, academicRecords = []) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-academic-record-edit-test';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  t.mock.method(RolePermission, 'findOne', () => query(null));
  const studentLookup = t.mock.method(Student, 'findOne', () => query(student));
  t.mock.method(AcademicRecord, 'find', () => query(academicRecords));
  const statusHistoryCreate = t.mock.method(StudentStatusHistory, 'create', async () => ({ _id: 'status-history-id' }));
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
    statusHistoryCreate,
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

test('faculty cannot save an invalid academic grade', async t => {
  const student = { _id: 'student-id', institutionId: '2021301234' };
  const recordUpdate = t.mock.method(AcademicRecord, 'findOneAndUpdate', async () => ({}));
  const { server, headers } = await serveFacultyRequest(t, student);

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
        grade: 1.1,
        isMajor: true,
        status: 'Ongoing'
      }]
    })
  });
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.message, 'subjects[0].grade must be 1.00 through 5.00 in increments of 0.25');
  assert.equal(recordUpdate.mock.callCount(), 0);
});

test('saving a major GWA of 2.75 automatically persists probation and history', async t => {
  const student = {
    _id: 'student-id',
    institutionId: '2021301234',
    academicStatus: { currentStatus: 'Regular', isOnProbation: false },
    async save() { this.saved = true; }
  };
  const records = [{
    subjects: [{
      subjectCode: 'IT301',
      subjectName: 'Database Management Systems',
      units: 3,
      grade: 2.75,
      isMajor: true,
      status: 'Completed'
    }]
  }];
  const recordUpdate = t.mock.method(AcademicRecord, 'findOneAndUpdate', async (filter, update) => ({
    _id: 'academic-record-id',
    academicYear: filter.academicYear,
    semester: filter.semester,
    subjects: update.$set.subjects
  }));
  const { server, headers, statusHistoryCreate } = await serveFacultyRequest(t, student, records);

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/students/2021301234/academic-records`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      academicYear: '2025-2026',
      semester: '1st Semester',
      subjects: records[0].subjects
    })
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(recordUpdate.mock.callCount(), 1);
  assert.equal(student.saved, true);
  assert.equal(student.academicStatus.currentStatus, 'Probationary');
  assert.equal(student.academicStatus.isOnProbation, true);
  assert.equal(student.majorGwaProbation.active, true);
  assert.equal(statusHistoryCreate.mock.callCount(), 1);
  assert.equal(payload.data.majorSubjectGwa, 2.75);
  assert.equal(payload.data.academicStatus.isOnProbation, true);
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

test('faculty can save an incomplete subject with a blank grade', async t => {
  const student = { _id: 'student-id', institutionId: '2021301234' };
  const recordUpdate = t.mock.method(AcademicRecord, 'findOneAndUpdate', async (filter, update) => ({
    _id: 'academic-record-id',
    academicYear: filter.academicYear,
    semester: filter.semester,
    subjects: update.$set.subjects
  }));
  const { server, headers } = await serveFacultyRequest(t, student);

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
        grade: null,
        isMajor: true,
        status: 'Incomplete'
      }]
    })
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(recordUpdate.mock.callCount(), 1);
  assert.equal(payload.data.subjects[0].status, 'Incomplete');
  assert.equal(payload.data.subjects[0].grade, null);
});
