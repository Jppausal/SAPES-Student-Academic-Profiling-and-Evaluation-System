const mongoose = require('mongoose');
const allowedGrades = Array.from({ length: 17 }, (_, index) => 1 + index * 0.25);

const subjectSchema = new mongoose.Schema(
  {
    subjectCode: {
      type: String,
      required: true,
      trim: true
    },

    subjectName: {
      type: String,
      required: true,
      trim: true
    },

    units: {
      type: Number,
      required: true,
      min: 0
    },

    grade: {
      type: Number,
      default: null,
      validate: {
        validator(value) {
          if (value === null || value === undefined) {
            return String(this.status || '').toLowerCase() === 'incomplete';
          }
          return allowedGrades.includes(value);
        },
        message: 'Grade must be 1.00 through 5.00 in increments of 0.25, or blank for Incomplete subjects'
      }
    },

    isMajor: {
      type: Boolean,
      required: true,
      default: false
    },

    status: {
      type: String,
      required: true,
      trim: true
    }
  },
  { _id: false }
);

const academicRecordSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true
    },

    academicYear: {
      type: String,
      required: true,
      trim: true
    },

    semester: {
      type: String,
      required: true,
      trim: true
    },

    isDemo: {
      type: Boolean,
      default: false
    },

    subjects: {
      type: [subjectSchema],
      required: true,
      default: []
    }
  },
  {
  timestamps: true,
  collection: 'academic_records'
}
);

academicRecordSchema.index(
  { studentId: 1, academicYear: 1, semester: 1 },
  { unique: true }
);

module.exports = mongoose.model('AcademicRecord', academicRecordSchema);
