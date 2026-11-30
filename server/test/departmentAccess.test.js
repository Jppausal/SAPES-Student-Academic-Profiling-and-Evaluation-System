const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DEPARTMENTS,
  buildStudentDepartmentFilter,
  getAssignedFacultyDepartment,
  getEnrollmentOfficerDepartment
} = require('../utils/departmentAccess');

test('resolves an enrollment officer department from its normalized code', () => {
  assert.equal(getEnrollmentOfficerDepartment({
    role: 'faculty',
    isVerifiedEnrollmentOfficer: true,
    departmentCode: ' it '
  }), DEPARTMENTS[0]);
});

test('scopes a verified officer filter to exactly one program', () => {
  const filter = buildStudentDepartmentFilter({
    role: 'faculty',
    isVerifiedEnrollmentOfficer: true,
    departmentCode: 'IT'
  }, { institutionId: '2021301234' });

  assert.deepEqual(filter, {
    $and: [
      { institutionId: '2021301234' },
      { 'classification.program': 'Bachelor of Information Technology' }
    ]
  });
});

test('rejects a verified officer without a configured department', () => {
  assert.equal(buildStudentDepartmentFilter({
    role: 'faculty',
    isVerifiedEnrollmentOfficer: true,
    departmentCode: 'UNKNOWN'
  }, { institutionId: '2021301234' }), null);
});

test('resolves a regular faculty department from its assigned department name', () => {
  const faculty = { role: 'faculty', department: 'Information Technology' };
  assert.equal(getAssignedFacultyDepartment(faculty), DEPARTMENTS[0]);
  assert.deepEqual(buildStudentDepartmentFilter(faculty, { institutionId: '2021301234' }), {
    $and: [
      { institutionId: '2021301234' },
      { 'classification.program': 'Bachelor of Information Technology' }
    ]
  });
});

test('fails closed for unassigned faculty and leaves administrators unrestricted', () => {
  const filter = { institutionId: '2021301234' };

  assert.equal(buildStudentDepartmentFilter({ role: 'faculty' }, filter), null);
  assert.equal(getEnrollmentOfficerDepartment({ role: 'faculty' }), undefined);
  assert.equal(buildStudentDepartmentFilter({ role: 'admin' }, filter), filter);
});
