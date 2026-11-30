const assert = require('node:assert/strict');
const test = require('node:test');
const { syncMajorGwaProbation } = require('../utils/academicStatus');

test('Major GWA at 2.75 activates automatic probation and a lower GWA restores prior status', () => {
  const originalEffectiveDate = new Date('2025-01-15T00:00:00.000Z');
  const transitionDate = new Date('2026-12-01T00:00:00.000Z');
  const student = {
    academicStatus: {
      currentStatus: 'Regular',
      isOnProbation: false,
      statusRemarks: 'Previously enrolled in good standing',
      effectiveDate: originalEffectiveDate
    }
  };

  const activated = syncMajorGwaProbation(student, 2.75, transitionDate);
  assert.equal(activated.transition, 'activated');
  assert.equal(student.academicStatus.currentStatus, 'Probationary');
  assert.equal(student.academicStatus.isOnProbation, true);
  assert.equal(student.majorGwaProbation.active, true);

  const cleared = syncMajorGwaProbation(student, 2.74, transitionDate);
  assert.equal(cleared.transition, 'cleared');
  assert.equal(student.academicStatus.currentStatus, 'Regular');
  assert.equal(student.academicStatus.isOnProbation, false);
  assert.equal(student.academicStatus.statusRemarks, 'Previously enrolled in good standing');
  assert.equal(student.academicStatus.effectiveDate, originalEffectiveDate);
  assert.equal(student.majorGwaProbation, undefined);
});

test('automatic Major GWA probation does not replace manually assigned probation', () => {
  const student = {
    academicStatus: {
      currentStatus: 'Probationary',
      isOnProbation: true,
      probationReason: 'Manually assigned for academic review'
    }
  };

  assert.equal(syncMajorGwaProbation(student, 3), null);
  assert.equal(student.academicStatus.probationReason, 'Manually assigned for academic review');
  assert.equal(student.majorGwaProbation, undefined);
});
