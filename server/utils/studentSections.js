const crypto = require('node:crypto');

const SECTION_LABELS = Object.freeze(['A', 'B', 'C', 'D']);

const normalizeSectionLabel = (value) => {
  const section = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (SECTION_LABELS.includes(section)) return section;

  const legacyMatch = section.match(/(?:^|[-\s])\d+([A-D])$/);
  return legacyMatch?.[1] || '';
};

const getRandomSection = () => SECTION_LABELS[crypto.randomInt(SECTION_LABELS.length)];

module.exports = { normalizeSectionLabel, getRandomSection };
