const express = require('express');
const Student = require('../models/Student');
const AcademicRecord = require('../models/AcademicRecord');
const FacultyEvaluation = require('../models/FacultyEvaluation');
const StudentStatusHistory = require('../models/StudentStatusHistory');
const authenticateToken = require('../middleware/authMiddleware');
const authorizeRoles = require('../middleware/roleMiddleware');
const { authorizePermission } = require('../middleware/permissionMiddleware');
const { validateAndNormalizeStudentProfile } = require('../utils/studentProfile');
const { calculateMajorSubjectGwa, calculateOverallGwa, withAcademicGwas, getLatestAcademicPeriod } = require('../utils/academicCalculations');
const { getAccountModelName } = require('../utils/accountCollections');
const { studentProfileUpdateLimiter } = require('../middleware/transactionRateLimiter');
const cloudinary = require('cloudinary').v2;
const { requireIntegration } = require('../utils/systemSettings');

const router = express.Router();
const studentAccountFilter = (userId) => ({ _id: userId });
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024;

const uploadMedicalCertificate = async (certificate, userId) => {
  if (!certificate?.fileData?.startsWith('data:')) return certificate;

  if (certificate.fileSize > MAX_UPLOAD_SIZE) {
    throw new Error('Uploaded file is too large. Please choose a file no larger than 50MB.');
  }

  let cloudinaryEnabled = false;
  try {
    await requireIntegration('cloudinary');
    cloudinaryEnabled = true;
  } catch (error) {
    if (certificate.fileSize <= 5 * 1024 * 1024) return certificate;
    throw error;
  }

  if (!cloudinaryEnabled) return certificate;

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  const cloudinaryConfigured = cloudName && apiKey && apiSecret;
  if (!cloudinaryConfigured && certificate.fileSize <= 5 * 1024 * 1024) {
    return certificate;
  }
  if (!cloudinaryConfigured) {
    throw new Error('Cloudinary storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.');
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret
  });

  let uploaded;
  try {
    const isPdf = certificate.fileType === 'application/pdf';
    const extension = isPdf ? '.pdf' : '';
    uploaded = await cloudinary.uploader.upload(certificate.fileData, {
      folder: 'sapes/student-medical-certificates',
      public_id: `${userId}-${Date.now()}${extension}`,
      resource_type: isPdf ? 'raw' : 'image'
    });
  } catch (error) {
    const providerMessage = error?.error?.message || error?.message || 'Cloudinary upload failed.';
    throw new Error(`Cloudinary upload failed: ${providerMessage}`);
  }

  return {
    ...certificate,
    fileData: uploaded.secure_url,
    cloudinaryPublicId: uploaded.public_id
  };
};

router.get(
  '/student',
  authenticateToken,
  authorizeRoles('student'),
  authorizePermission('view_own_profile'),
  async (req, res) => {
    try {
      const student = await Student.findOne(
        studentAccountFilter(req.user.userId),
        {
          _id: 0,
          institutionId: 1,
          personalInformation: 1,
          enrollmentInformation: 1,
          contactInformation: 1,
          addresses: 1,
          educationalBackground: 1,
          classification: 1,
          religiousInformation: 1,
          healthInformation: 1,
          academicStatus: 1
        }
      ).lean();

      if (!student) {
        return res.status(404).json({
          success: false,
          message: 'Student profile not found'
        });
      }

      res.json({
        success: true,
        data: {
          ...student,
          classification: student.classification || {},
          religiousInformation: student.religiousInformation || {},
          enrollmentInformation: student.enrollmentInformation || {},
          contactInformation: student.contactInformation || {},
          addresses: student.addresses || {},
          educationalBackground: student.educationalBackground || {},
          healthInformation: student.healthInformation || {}
        }
      });
    } catch (error) {
      console.error('Error fetching authenticated student profile:', error);

      res.status(500).json({
        success: false,
        message: 'Server error'
      });
    }
  }
);

router.put(
  '/student/profile',
  authenticateToken,
  authorizeRoles('student'),
  authorizePermission('edit_own_profile'),
  studentProfileUpdateLimiter,
  async (req, res) => {
    try {
      const body = req.body || {};
      const profileUpdate = validateAndNormalizeStudentProfile(body);
      if (profileUpdate.error) {
        return res.status(400).json({ success: false, message: profileUpdate.error });
      }

      const student = await Student.findOne(studentAccountFilter(req.user.userId));
      if (!student) {
        return res.status(404).json({ success: false, message: 'Student profile not found' });
      }

      if (profileUpdate.value.healthInformation?.medicalCertificate?.fileData?.startsWith('data:')) {
        profileUpdate.value.healthInformation.medicalCertificate = await uploadMedicalCertificate(
          profileUpdate.value.healthInformation.medicalCertificate,
          req.user.userId
        );
      }

      for (const sectionName of Object.keys(profileUpdate.value)) {
        if (!student[sectionName]) student[sectionName] = {};
        Object.assign(student[sectionName], profileUpdate.value[sectionName]);
      }

      const firstName = student.personalInformation?.firstName?.trim();
      const lastName = student.personalInformation?.lastName?.trim();
      if (!firstName || !lastName) {
        return res.status(400).json({ success: false, message: 'First name and last name are required' });
      }

      student.firstName = firstName;
      student.lastName = lastName;
      if (typeof student.markModified === 'function') {
        student.markModified('firstName');
        student.markModified('lastName');
      }

      await student.save();
      const updatedSections = Object.keys(body);
      const isTransferee = Boolean(body.classification?.isTransferee || body.classification?.studentType === 'transferee');
      const isShifter = Boolean(body.classification?.isShifter || body.classification?.studentType === 'shifter');
      const studentType = body.classification?.studentType || student.classification?.studentType;

      await require('../models/AuditLog').create({
        userId: req.user.userId,
        userRole: req.user.role,
        userModel: getAccountModelName(req.user.role),
        action: 'STUDENT_PROFILE_UPDATED',
        targetType: 'student_profile',
        targetId: student._id,
        details: {
          updatedSections,
          studentType,
          isTransferee,
          isShifter,
          hasContactUpdate: Boolean(body.contactInformation),
          hasPersonalUpdate: Boolean(body.personalInformation),
          hasAddressesUpdate: Boolean(body.addresses)
        }
      });

      return res.json({
        success: true,
        message: 'Student profile updated successfully',
        data: {
          institutionId: student.institutionId,
          personalInformation: student.personalInformation,
          classification: student.classification || {},
          religiousInformation: student.religiousInformation || {},
          enrollmentInformation: student.enrollmentInformation || {},
          contactInformation: student.contactInformation || {},
          addresses: student.addresses || {},
          educationalBackground: student.educationalBackground || {},
          healthInformation: student.healthInformation || {},
          academicStatus: student.academicStatus
        }
      });
    } catch (error) {
      console.error('Error updating authenticated student profile:', error);
      if (
        error?.message?.includes('Cloudinary storage is not configured')
        || error?.message?.startsWith('Cloudinary upload failed:')
        || error?.message?.includes('Uploaded file is too large')
      ) {
        return res.status(502).json({ success: false, message: error.message });
      }
      return res.status(500).json({
        success: false,
        message: error?.message || 'Unable to save student profile.'
      });
    }
  }
);

router.get(
  '/student/report',
  authenticateToken,
  authorizeRoles('student'),
  authorizePermission('view_own_academic_record'),
  async (req, res) => {
    try {
      const student = await Student.findOne(
        studentAccountFilter(req.user.userId),
        {
          _id: 1,
          institutionId: 1,
          personalInformation: 1,
          enrollmentInformation: 1,
          classification: 1,
          religiousInformation: 1,
          academicStatus: 1
        }
      ).lean();

      if (!student) {
        return res.status(404).json({
          success: false,
          message: 'Student profile not found'
        });
      }

      const [academicRecords, facultyEvaluation, statusHistory] = await Promise.all([
        AcademicRecord.find(
          { studentId: student._id },
          { _id: 0, academicYear: 1, semester: 1, subjects: 1, isDemo: 1 }
        ).sort({ academicYear: -1, semester: -1 }).lean(),
        FacultyEvaluation.findOne({ studentId: student._id })
          .sort({ evaluatedAt: -1 })
          .select('-_id evaluationStatus reasons remarks evaluatedAt clarificationNotes')
          .lean(),
        StudentStatusHistory.find(
          { studentId: student._id },
          { _id: 0, status: 1, reason: 1, effectiveDate: 1, remarks: 1 }
        ).sort({ effectiveDate: -1 }).lean()
      ]);

      const academicRecordsWithGwa = withAcademicGwas(academicRecords);
      const overallGwa = calculateOverallGwa(academicRecords);
      const majorSubjectGwa = calculateMajorSubjectGwa(academicRecords);

      const { _id, ...safeStudent } = student;
      res.json({
        success: true,
        data: {
          student: safeStudent,
          academicRecords: academicRecordsWithGwa,
          facultyEvaluation: facultyEvaluation ? {
            evaluationStatus: facultyEvaluation.evaluationStatus,
            reasons: facultyEvaluation.reasons || [],
            remarks: facultyEvaluation.remarks || '',
            evaluatedAt: facultyEvaluation.evaluatedAt,
            clarificationNotes: (facultyEvaluation.clarificationNotes || []).map((note) => ({
              id: String(note._id),
              text: note.text,
              createdAt: note.createdAt,
              replies: (note.replies || []).map((reply) => ({
                text: reply.text,
                createdAt: reply.createdAt
              }))
            }))
          } : null,
          overallGwa,
          majorSubjectGwa,
          latestAcademicPeriod: getLatestAcademicPeriod(academicRecords),
          statusHistory
        }
      });
    } catch (error) {
      console.error('Error fetching authenticated student report:', error);

      res.status(500).json({
        success: false,
        message: 'Server error'
      });
    }
  }
);

module.exports = router;
