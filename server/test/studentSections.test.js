const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeSectionLabel, getRandomSection } = require('../utils/studentSections');
const { normalizeImportRow } = require('../utils/bulkStudentImport');

test('normalizes legacy section strings to their A-D label', () => {
  assert.equal(normalizeSectionLabel('1A'), 'A');
  assert.equal(normalizeSectionLabel('2A'), 'A');
  assert.equal(normalizeSectionLabel('BSAT-2B'), 'B');
  assert.equal(normalizeSectionLabel('c'), 'C');
  assert.equal(normalizeSectionLabel('1E'), '');
});

test('random section assignment stays within A-D', () => {
  for (let index = 0; index < 100; index += 1) {
    assert.match(getRandomSection(), /^[A-D]$/);
  }
});

test('bulk imports normalize legacy sections and reject unsupported labels', () => {
  const row = { institutionId: 'test-1', firstName: 'Test', lastName: 'Student', section: 'BSAT-2B' };
  assert.equal(normalizeImportRow(row, 0).data.section, 'B');
  assert.equal(normalizeImportRow({ ...row, section: '1E' }, 0).isValid, false);
});
