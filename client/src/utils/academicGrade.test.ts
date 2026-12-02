import assert from 'node:assert/strict';
import test from 'node:test';
import { ACADEMIC_GRADE_OPTIONS, isAllowedAcademicGrade, isAtRiskAcademicGrade, isMajorGwaAtRisk } from './academicGrade';

test('allows only grades from 1.00 through 5.00 in quarter increments', () => {
  assert.equal(ACADEMIC_GRADE_OPTIONS.length, 17);
  assert.equal(ACADEMIC_GRADE_OPTIONS[0], 1);
  assert.equal(ACADEMIC_GRADE_OPTIONS.at(-1), 5);
  assert.equal(isAllowedAcademicGrade(1.25), true);
  assert.equal(isAllowedAcademicGrade(5), true);
  assert.equal(isAllowedAcademicGrade(0), false);
  assert.equal(isAllowedAcademicGrade(1.1), false);
  assert.equal(isAllowedAcademicGrade(5.25), false);
});

test('marks major GWA of 2.50 or higher for attention', () => {
  assert.equal(isMajorGwaAtRisk(2.49), false);
  assert.equal(isMajorGwaAtRisk(2.5), true);
  assert.equal(isMajorGwaAtRisk(2.75), true);
  assert.equal(isMajorGwaAtRisk(undefined), false);
});

test('keeps individual-grade styling threshold separate from major GWA alert', () => {
  assert.equal(isAtRiskAcademicGrade(2.75), true);
  assert.equal(isAtRiskAcademicGrade(2.5), false);
});
