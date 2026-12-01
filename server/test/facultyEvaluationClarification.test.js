const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const FacultyEvaluation = require('../models/FacultyEvaluation');
const RolePermission = require('../models/RolePermission');
const Student = require('../models/Student');
const facultyEvaluationRoutes = require('../routes/facultyEvaluationRoutes');

const queryResult = (value) => ({
  select() { return this; },
  lean: async () => value
});

test('students can submit clarification notes only for their own not eligible evaluation', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-evaluation-clarification-test-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const student = { _id: 'student-document-id', institutionId: '2021301234' };
  let evaluationStatus = 'not_eligible';
  let savedNotes = [];
  t.mock.method(RolePermission, 'findOne', () => queryResult(null));
  t.mock.method(Student, 'findOne', (filter) => queryResult(
    filter._id === student._id && filter.institutionId === student.institutionId ? student : null
  ));
  t.mock.method(FacultyEvaluation, 'findOne', (filter) => ({
    sort() { return this; },
    select() { return this; },
    lean: async () => filter.studentId === student._id
      ? { _id: 'evaluation-document-id', evaluationStatus }
      : null
  }));
  t.mock.method(FacultyEvaluation, 'findOneAndUpdate', (filter, update) => {
    assert.deepEqual(filter, { _id: 'evaluation-document-id', evaluationStatus: 'not_eligible' });
    const note = {
      _id: '65a000000000000000000001',
      text: update.$push.clarificationNotes.text,
      createdAt: new Date().toISOString(),
      replies: []
    };
    savedNotes = [...savedNotes, note];
    return {
      select() { return this; },
      lean: async () => ({ clarificationNotes: savedNotes })
    };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/faculty-evaluations', facultyEvaluationRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    userId: student._id,
    role: 'student'
  }, process.env.JWT_SECRET);
  const endpoint = `http://127.0.0.1:${server.address().port}/api/faculty-evaluations/students/${student.institutionId}/clarification`;
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: 'Could you explain why I am not eligible?' })
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.note.text, 'Could you explain why I am not eligible?');
  assert.equal(typeof payload.data.note.createdAt, 'string');

  const blankResponse = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: '   ' })
  });
  assert.equal(blankResponse.status, 400);

  const otherStudentResponse = await fetch(
    `http://127.0.0.1:${server.address().port}/api/faculty-evaluations/students/2021309999/clarification`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'Check my evaluation.' })
    }
  );
  assert.equal(otherStudentResponse.status, 404);

  evaluationStatus = 'eligible';
  const staleDecisionResponse = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: 'Please clarify this decision.' })
  });
  assert.equal(staleDecisionResponse.status, 409);
  assert.equal(savedNotes.length, 1);
});

test('assigned faculty can persist a reply to a student clarification request', async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'faculty-clarification-reply-test-secret';
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const student = { _id: 'student-document-id' };
  const facultyId = 'faculty-document-id';
  const noteId = '65a000000000000000000001';
  const savedNote = {
    _id: noteId,
    text: 'Why am I not eligible?',
    createdAt: new Date('2026-11-30T08:00:00.000Z'),
    replies: [{
      text: 'Your missing prerequisite is listed in the evaluation remarks.',
      facultyId,
      createdAt: new Date('2026-11-30T09:00:00.000Z')
    }]
  };

  t.mock.method(RolePermission, 'findOne', () => queryResult(null));
  t.mock.method(Student, 'findOne', (filter) => {
    assert.deepEqual(filter, {
      $and: [
        { institutionId: '2021301234', accountStatus: 'active' },
        { 'classification.program': 'Bachelor of Information Technology' }
      ]
    });
    return queryResult(student);
  });
  t.mock.method(FacultyEvaluation, 'findOne', (filter) => {
    assert.deepEqual(filter, { studentId: student._id });
    return {
      sort() { return this; },
      select() { return this; },
      lean: async () => ({ _id: 'evaluation-document-id' })
    };
  });
  t.mock.method(FacultyEvaluation, 'findOneAndUpdate', (filter, update) => {
    assert.deepEqual(filter, {
      _id: 'evaluation-document-id',
      'clarificationNotes._id': noteId
    });
    assert.deepEqual(update, {
      $push: {
        'clarificationNotes.$.replies': {
          text: 'Your missing prerequisite is listed in the evaluation remarks.',
          facultyId
        }
      },
      $inc: { version: 1 }
    });
    return {
      select() { return this; },
      lean: async () => ({ clarificationNotes: [savedNote] })
    };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/faculty-evaluations', facultyEvaluationRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const token = jwt.sign({
    tokenType: 'access',
    userId: facultyId,
    role: 'faculty',
    departmentCode: 'IT'
  }, process.env.JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/faculty-evaluations/students/2021301234/clarification/${noteId}/replies`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text: savedNote.replies[0].text })
    }
  );

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.note.id, noteId);
  assert.equal(payload.data.note.replies[0].text, savedNote.replies[0].text);
  assert.equal(payload.data.note.replies[0].createdAt, savedNote.replies[0].createdAt.toISOString());
});
