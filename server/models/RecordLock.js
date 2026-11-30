const mongoose = require('mongoose');

const RecordLockSchema = new mongoose.Schema(
  {
    resourceType: {
      type: String,
      required: true,
      enum: ['STUDENT', 'ACADEMIC_RECORD', 'FACULTY_EVALUATION', 'REPORT'],
      default: 'STUDENT',
      index: true
    },
    resourceId: {
      type: String,
      required: true,
      index: true
    },
    // Guarantees strictly one EXCLUSIVE lock document per resource at the DB index level
    exclusiveKey: {
      type: String,
      unique: true,
      sparse: true
    },
    lockMode: {
      type: String,
      required: true,
      enum: ['EXCLUSIVE', 'SHARED'],
      default: 'EXCLUSIVE'
    },
    lockState: {
      type: String,
      enum: ['LOCKED', 'RELEASED'],
      default: 'LOCKED',
      index: true
    },
    lockedBy: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        index: true,
        default: null
      },
      username: { type: String, default: '' },
      role: { type: String, default: '' },
      fullName: { type: String, default: '' },
      accessedAt: { type: Date, default: Date.now }
    },
    transactionId: {
      type: String,
      required: true,
      index: true
    },
    lockToken: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    reason: {
      type: String,
      default: 'Transaction in Progress'
    },
    waitingUsers: {
      type: [
        {
          userId: { type: mongoose.Schema.Types.ObjectId, required: true },
          username: { type: String, required: true },
          fullName: { type: String, default: '' },
          role: { type: String, default: '' },
          status: { type: String, default: 'BLOCKED_WAITING' },
          lockedOutBy: { type: String, default: '' },
          requestedAt: { type: Date, default: Date.now },
          _id: false
        }
      ],
      default: []
    },
    transactions: {
      type: [
        {
          order: { type: Number, required: true },
          transactionId: { type: String, required: true },
          userId: { type: mongoose.Schema.Types.ObjectId, required: true },
          username: { type: String, required: true },
          fullName: { type: String, default: '' },
          role: { type: String, default: '' },
          lockStatus: {
            type: String,
            enum: [
              'GRANTED_LOCK_OWNER',
              'BLOCKED_LOCKED',
              'COMMITTED_RELEASED',
              'TAKEN_OVER_LOCK_OWNER'
            ],
            required: true
          },
          lockedBy: { type: String, default: null },
          accessedAt: { type: Date, required: true },
          releasedAt: { type: Date, default: null },
          takenOverAt: { type: Date, default: null },
          _id: false
        }
      ],
      default: []
    },
    acquiredAt: {
      type: Date,
      default: Date.now
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 } // MongoDB TTL index: removes expired locks automatically
    }
  },
  {
    timestamps: true,
    collection: 'record_locks'
  }
);

RecordLockSchema.index({ resourceType: 1, resourceId: 1, expiresAt: 1 });

module.exports = mongoose.model('RecordLock', RecordLockSchema);
