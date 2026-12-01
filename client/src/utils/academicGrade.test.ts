import assert from 'node:assert/strict';
import test from 'node:test';
import { isAtRiskAcademicGrade } from './academicGrade';

test('marks academic grades of 2.75 or higher as at risk', () => {
  assert.equal(isAtRiskAcademicGrade(2.74), false);
  assert.equal(isAtRiskAcademicGrade(2.75), true);
  assert.equal(isAtRiskAcademicGrade(3), true);
});
