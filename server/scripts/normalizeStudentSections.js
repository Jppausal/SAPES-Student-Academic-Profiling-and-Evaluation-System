require('dotenv').config({ path: require('node:path').resolve(__dirname, '..', '.env'), quiet: true });

const mongoose = require('mongoose');
const Student = require('../models/Student');
const { connectCloudDatabase } = require('../utils/database');
const { getRandomSection, normalizeSectionLabel } = require('../utils/studentSections');

const isApply = process.argv.includes('--apply');
const activeStatuses = ['enrolled', 'processing'];

async function main() {
  await connectCloudDatabase({ serverSelectionTimeoutMS: 10000 });

  const students = await Student.find({
    $or: [
      { section: { $type: 'string', $nin: ['A', 'B', 'C', 'D', ''] } },
      { enrollmentStatus: { $in: activeStatuses }, section: { $in: [null, ''] } }
    ]
  }).select('section enrollmentStatus').lean();

  const updates = students.map((student) => {
    const section = normalizeSectionLabel(student.section) || (
      activeStatuses.includes(student.enrollmentStatus) ? getRandomSection() : ''
    );
    if (!section) {
      throw new Error('Found a student with an unsupported legacy section; no records were changed.');
    }
    return { updateOne: { filter: { _id: student._id }, update: { $set: { section } } } };
  }).filter((operation, index) => operation.updateOne.update.$set.section !== students[index].section);

  const normalizedCount = students.filter((student) => normalizeSectionLabel(student.section)).length;
  const randomAssignmentCount = updates.length - normalizedCount;
  console.log(JSON.stringify({
    mode: isApply ? 'apply' : 'dry-run',
    recordsToNormalize: normalizedCount,
    missingActiveSectionsToAssign: randomAssignmentCount
  }));

  if (isApply && updates.length) {
    const result = await Student.bulkWrite(updates);
    console.log(JSON.stringify({ modifiedCount: result.modifiedCount }));
  }
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
