const test = require('node:test');
const assert = require('node:assert/strict');

const { validateAndNormalizeAcademicRecord } = require('../utils/academicRecord');

const validRecord = () => ({
  academicYear: ' 2026-2027 ',
  semester: ' 1st Semester ',
  subjects: [{
    subjectCode: ' it301 ',
    subjectName: ' Database Management Systems ',
    units: 3,
    grade: 1.5,
    isMajor: true,
    status: ' Completed '
  }]
});

test('normalizes a valid academic record', () => {
  const result = validateAndNormalizeAcademicRecord(validRecord());

  assert.equal(result.error, undefined);
  assert.equal(result.value.academicYear, '2026-2027');
  assert.equal(result.value.semester, '1st Semester');
  assert.deepEqual(result.value.subjects[0], {
    subjectCode: 'IT301',
    subjectName: 'Database Management Systems',
    units: 3,
    grade: 1.5,
    isMajor: true,
    status: 'Completed'
  });
});

test('rejects unsupported fields and malformed subject values', () => {
  const unsupported = validateAndNormalizeAcademicRecord({
    ...validRecord(),
    studentId: 'client-selected-id'
  });
  const invalidGrade = validRecord();
  invalidGrade.subjects[0].grade = 6;

  assert.equal(unsupported.error, 'studentId is not supported');
  assert.equal(
    validateAndNormalizeAcademicRecord(invalidGrade).error,
    'subjects[0].grade must be 1.00 through 5.00 in increments of 0.25'
  );
});

test('rejects grades outside the quarter-step scale', () => {
  for (const grade of [0, 0.75, 1.1, 5.25]) {
    const record = validRecord();
    record.subjects[0].grade = grade;
    assert.equal(
      validateAndNormalizeAcademicRecord(record).error,
      'subjects[0].grade must be 1.00 through 5.00 in increments of 0.25'
    );
  }

  for (const grade of [1, 1.25, 1.5, 1.75, 2.75, 5]) {
    const record = validRecord();
    record.subjects[0].grade = grade;
    assert.equal(validateAndNormalizeAcademicRecord(record).error, undefined);
  }
});

test('rejects duplicate subject codes within a term', () => {
  const record = validRecord();
  record.subjects.push({
    ...record.subjects[0],
    subjectCode: 'IT301'
  });

  assert.equal(
    validateAndNormalizeAcademicRecord(record).error,
    'subjects[1].subjectCode must be unique within the record'
  );
});

test('allows Incomplete status with a blank grade', () => {
  const record = validRecord();
  record.subjects[0].status = 'Incomplete';
  record.subjects[0].grade = null;

  const result = validateAndNormalizeAcademicRecord(record);
  assert.equal(result.error, undefined);
  assert.equal(result.value.subjects[0].status, 'Incomplete');
  assert.equal(result.value.subjects[0].grade, null);
});

test('rejects Incomplete status when a grade is provided', () => {
  const record = validRecord();
  record.subjects[0].status = 'Incomplete';
  record.subjects[0].grade = 1.25;

  assert.equal(
    validateAndNormalizeAcademicRecord(record).error,
    'subjects[0].grade must be blank when status is Incomplete'
  );
});
