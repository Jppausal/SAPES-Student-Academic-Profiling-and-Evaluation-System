const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const authenticateToken = require('../middleware/authMiddleware');
const authorizeRoles = require('../middleware/roleMiddleware');
const { authorizePermission } = require('../middleware/permissionMiddleware');
const {
  findAccountByIdAcrossRoles,
  findAccountByIdentifier,
  getAccountModel
} = require('../utils/accountCollections');
const {
  isInstitutionalEmail,
  normalizeInstitutionalEmail,
  resolveStudentInstitutionIdentity
} = require('../utils/institutionalIdentity');
const { enforcePasswordNotBreached } = require('../utils/pwnedPasswords');

const router = express.Router();
const MAX_LIMIT = 100;
const validRoles = ['student', 'faculty', 'admin', 'superadmin'];
const manageableRolesByOperator = {
  admin: ['student', 'faculty'],
  superadmin: ['admin', 'superadmin']
};
const validAccountStatuses = ['active', 'inactive', 'suspended'];
const roleEmailDomains = {
  student: 'student.buksu.edu.ph',
  faculty: 'faculty.buksu.edu.ph'
};

const isValidAccountEmail = (email, role) => {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return false;
  }
  const requiredDomain = roleEmailDomains[role];
  return !requiredDomain || email.trim().toLowerCase().endsWith(`@${requiredDomain}`);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toSafeUser = (user) => ({
  id: user._id,
  username: user.username,
  firstName: user.firstName || user.personalInformation?.firstName || '',
  lastName: user.lastName || user.personalInformation?.lastName || '',
  email: user.email || '',
  studentNumber: user.studentNumber || user.institutionId || '',
  employeeId: user.employeeId || '',
  department: user.department || '',
  ...(user.role === 'faculty'
    ? {
        designation: user.designation || 'Verified enrollment officer',
        departmentCode: user.departmentCode || '',
        isVerifiedEnrollmentOfficer: Boolean(user.isVerifiedEnrollmentOfficer)
      }
    : {}),
  role: user.role,
  accountStatus: user.accountStatus,
  createdAt: user.createdAt
});

const getAuditActorModel = (role) => ({
  admin: 'AdminUser',
  superadmin: 'SuperAdminUser',
  faculty: 'FacultyUser',
  student: 'Student'
}[role]);

const canManageRole = (operatorRole, targetRole) =>
  manageableRolesByOperator[operatorRole]?.includes(targetRole) || false;

router.get(
  '/',
  authenticateToken,
  authorizeRoles('admin', 'superadmin'),
  authorizePermission('manage_users'),
  async (req, res) => {
    try {
      const {
        role,
        accountStatus,
        search,
        page: pageParam = '1',
        limit: limitParam = '20'
      } = req.query;
      const page = Number(pageParam);
      const limit = Number(limitParam);

      if (
        !Number.isInteger(page) ||
        page < 1 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MAX_LIMIT
      ) {
        return res.status(400).json({
          success: false,
          message: `page must be a positive integer and limit must be an integer from 1 to ${MAX_LIMIT}`
        });
      }

      const filter = {};

      if (role !== undefined) {
        if (!validRoles.includes(role)) {
          return res.status(400).json({
            success: false,
            message: 'role must be one of student, faculty, admin, or superadmin'
          });
        }
        if (!canManageRole(req.user.role, role)) {
          return res.status(403).json({ success: false, message: 'You cannot manage accounts for this role' });
        }
        filter.role = role;
      }

      if (accountStatus !== undefined) {
        if (!validAccountStatuses.includes(accountStatus)) {
          return res.status(400).json({
            success: false,
            message: 'accountStatus must be one of active, inactive, or suspended'
          });
        }
        filter.accountStatus = accountStatus;
      }

      if (search !== undefined) {
        if (typeof search !== 'string' || !search.trim()) {
          return res.status(400).json({
            success: false,
            message: 'search must be a non-empty string'
          });
        }
        filter.username = {
          $regex: escapeRegex(search.trim()),
          $options: 'i'
        };
      }

      const visibleRoles = role ? [role] : manageableRolesByOperator[req.user.role];
      const entries = visibleRoles.map((accountRole) => [accountRole, getAccountModel(accountRole)]);
      const [counts, accountsByRole] = await Promise.all([
        Promise.all(entries.map(([, AccountModel]) => AccountModel.countDocuments(filter))),
        Promise.all(entries.map(async ([accountRole, AccountModel]) => ({
          role: accountRole,
          accounts: await AccountModel.find(filter)
            .select('username firstName lastName email studentNumber institutionId personalInformation employeeId department designation departmentCode isVerifiedEnrollmentOfficer role accountStatus createdAt')
            .lean()
        })))
      ]);
      const total = counts.reduce((sum, count) => sum + count, 0);
      const users = accountsByRole
        .flatMap(({ role: accountRole, accounts }) => accounts.map((account) => ({
          ...account,
          role: accountRole
        })))
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
          || String(b._id).localeCompare(String(a._id)))
        .slice((page - 1) * limit, page * limit);

      res.json({
        success: true,
        data: {
          users: users.map(toSafeUser),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
          }
        }
      });
    } catch (error) {
      console.error('Error fetching users:', error);

      res.status(500).json({
        success: false,
        message: 'Server error'
      });
    }
  }
);

router.post(
  '/',
  authenticateToken,
  authorizeRoles('admin', 'superadmin'),
  authorizePermission('manage_users'),
  async (req, res) => {
    let createdUser = null;
    let createdAccountModel = null;
    try {
      const body = req.body || {};
      const allowedFields = ['username', 'password', 'role', 'accountStatus', 'firstName', 'lastName', 'email', 'studentNumber', 'employeeId', 'department'];
      const unsupportedFields = Object.keys(body).filter(
        (field) => !allowedFields.includes(field)
      );

      if (unsupportedFields.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Unsupported user fields'
        });
      }

      const { username = '', password, role, accountStatus = 'active', firstName = '', lastName = '', email = '', studentNumber = '', employeeId = '', department = '' } = body;

      for (const [field, value] of Object.entries({ username, firstName, lastName, email, studentNumber, employeeId, department })) {
        if (typeof value !== 'string') {
          return res.status(400).json({ success: false, message: `${field} must be a string` });
        }
      }

      const minimumPasswordLength = role === 'superadmin' ? 12 : 8;
      if (typeof password !== 'string' || password.length < minimumPasswordLength) {
        return res.status(400).json({
          success: false,
          message: `Password must be at least ${minimumPasswordLength} characters`
        });
      }

      if (!validRoles.includes(role)) {
        return res.status(400).json({
          success: false,
          message: 'role must be one of student, faculty, admin, or superadmin'
        });
      }
      if (!canManageRole(req.user.role, role)) {
        return res.status(403).json({ success: false, message: 'You cannot create accounts for this role' });
      }

      if (!validAccountStatuses.includes(accountStatus)) {
        return res.status(400).json({
          success: false,
          message: 'accountStatus must be one of active, inactive, or suspended'
        });
      }

      if (!firstName.trim() || !lastName.trim()) {
        return res.status(400).json({ success: false, message: 'First name and last name are required' });
      }

      const normalizedEmail = normalizeInstitutionalEmail(email);
      if (!isValidAccountEmail(normalizedEmail, role) || !isInstitutionalEmail(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: roleEmailDomains[role]
            ? `A valid @${roleEmailDomains[role]} email is required`
            : 'A valid BukSU institutional email is required'
        });
      }

      let accountUsername = username.trim();
      let institutionId;
      if (role === 'student') {
        const identity = resolveStudentInstitutionIdentity({
          email: normalizedEmail,
          studentNumber
        });
        if (identity.error || !/^\d{10}$/.test(identity.institutionId || '')) {
          return res.status(400).json({
            success: false,
            message: identity.error || 'Student email must contain a 10-digit student number'
          });
        }
        accountUsername = identity.username;
        institutionId = identity.institutionId;
      } else if (!accountUsername) {
        return res.status(400).json({ success: false, message: 'A valid username is required' });
      }

      const existingUsername = await findAccountByIdentifier(accountUsername, ['username', 'institutionId', 'studentNumber']);
      const existingEmail = await findAccountByIdentifier(normalizedEmail, ['email']);
      if (existingUsername.account || existingUsername.ambiguous || existingEmail.account || existingEmail.ambiguous) {
        return res.status(409).json({ success: false, message: 'Username, student number, or email already exists' });
      }
      const AccountModel = getAccountModel(role);
      if (!AccountModel) {
        return res.status(400).json({ success: false, message: 'Unsupported account role' });
      }

      const breachCheck = await enforcePasswordNotBreached({
        password,
        req,
        actor: {
          userId: req.user.userId,
          role: req.user.role,
          userModel: getAuditActorModel(req.user.role),
          targetType: 'user'
        },
        context: 'admin_user_creation'
      });
      if (breachCheck.blocked) {
        return res.status(breachCheck.status).json(breachCheck.payload);
      }

      createdAccountModel = AccountModel;
      const passwordHash = await bcrypt.hash(password, 12);
      const user = await AccountModel.create(role === 'student' ? {
        username: accountUsername,
        institutionId,
        passwordHash,
        role,
        accountStatus,
        email: normalizedEmail,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        contactInformation: { institutionalEmail: normalizedEmail },
        personalInformation: {
          firstName: firstName.trim(),
          lastName: lastName.trim()
        },
        classification: { studentType: 'regular' }
      } : {
        username: accountUsername,
        passwordHash,
        role,
        accountStatus,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: normalizedEmail,
        employeeId: employeeId.trim(),
        department: department.trim()
      });
      createdUser = user;

      await AuditLog.create({
        userId: req.user.userId,
        userRole: req.user.role,
        userModel: getAuditActorModel(req.user.role),
        action: 'USER_CREATED',
        targetType: 'user',
        targetId: user._id,
        details: {
          username: user.username,
          role: user.role,
          userId: user._id
        }
      });

      return res.status(201).json({
        success: true,
        message: 'User created successfully',
        data: {
          user: toSafeUser(user)
        }
      });
    } catch (error) {
      if (createdUser) {
        const cleanupResult = await createdAccountModel.deleteOne({ _id: createdUser._id });
        if (cleanupResult.deletedCount !== 1) {
          console.error('Unable to fully roll back failed account creation');
        }
      }

      if (error?.code === 11000 && error.keyPattern?.username) {
        return res.status(409).json({
          success: false,
          message: 'Username already exists'
        });
      }

      console.error('Error creating user:', error);

      res.status(500).json({
        success: false,
        message: 'Server error'
      });
    }
  }
);

router.put(
  '/:userId',
  authenticateToken,
  authorizeRoles('admin', 'superadmin'),
  authorizePermission('manage_users'),
  async (req, res) => {
    try {
      const { userId } = req.params;
      const body = req.body || {};
      const allowedFields = ['username', 'password', 'role', 'accountStatus', 'firstName', 'lastName', 'email', 'studentNumber', 'employeeId', 'department'];
      const unsupportedFields = Object.keys(body).filter(
        (field) => !allowedFields.includes(field)
      );

      if (unsupportedFields.length > 0 || !mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
          success: false,
          message: unsupportedFields.length > 0 ? 'Unsupported user fields' : 'Invalid user ID'
        });
      }

      const { username, password, role, accountStatus, firstName, lastName, email, studentNumber, employeeId, department } = body;
      const updates = {};

      if (username !== undefined) {
        if (typeof username !== 'string' || !username.trim()) {
          return res.status(400).json({ success: false, message: 'A valid username is required' });
        }
      }
      if (password !== undefined) {
        if (typeof password !== 'string' || password.length < 8) {
          return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
        }
      }
      if (role !== undefined && !validRoles.includes(role)) {
        return res.status(400).json({ success: false, message: 'role must be one of student, faculty, admin, or superadmin' });
      }
      for (const [field, value] of Object.entries({ firstName, lastName, email, studentNumber, employeeId, department })) {
        if (value !== undefined && typeof value !== 'string') {
          return res.status(400).json({ success: false, message: `${field} must be a string` });
        }
        if (['firstName', 'lastName'].includes(field) && value !== undefined && !value.trim()) {
          return res.status(400).json({ success: false, message: `${field} must not be empty` });
        }
        if (value !== undefined) updates[field] = value.trim();
      }
      if (accountStatus !== undefined && !validAccountStatuses.includes(accountStatus)) {
        return res.status(400).json({ success: false, message: 'accountStatus must be one of active, inactive, or suspended' });
      }
      const targetRole = req.query.role;
      if (targetRole !== undefined && !validRoles.includes(targetRole)) {
        return res.status(400).json({ success: false, message: 'role must be one of student, faculty, admin, or superadmin' });
      }
      if (targetRole && !canManageRole(req.user.role, targetRole)) {
        return res.status(403).json({ success: false, message: 'You cannot manage accounts for this role' });
      }
      const lookup = targetRole
        ? { account: await getAccountModel(targetRole).findById(userId), role: targetRole, ambiguous: false }
        : await findAccountByIdAcrossRoles(userId);
      if (lookup.ambiguous) {
        return res.status(409).json({ success: false, message: 'This ID exists in multiple role collections. Specify the account role.' });
      }
      const existingUser = lookup.account;
      if (!existingUser) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }
      if (!canManageRole(req.user.role, lookup.role)) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }
      if (password !== undefined) {
        const minimumPasswordLength = lookup.role === 'superadmin' ? 12 : 8;
        if (typeof password !== 'string' || password.length < minimumPasswordLength) {
          return res.status(400).json({
            success: false,
            message: `${lookup.role === 'superadmin' ? 'Superadmin passwords' : 'Passwords'} must be at least ${minimumPasswordLength} characters`
          });
        }
      }
      if (password !== undefined) {
        const breachCheck = await enforcePasswordNotBreached({
          password,
          req,
          actor: {
            userId: req.user.userId,
            role: req.user.role,
            userModel: getAuditActorModel(req.user.role),
            targetType: 'user',
            targetId: existingUser._id
          },
          context: 'admin_user_password_update'
        });
        if (breachCheck.blocked) {
          return res.status(breachCheck.status).json(breachCheck.payload);
        }
      }

      const currentStudentNumber = existingUser.institutionId || existingUser.studentNumber;
      const targetStudentNumber = lookup.role === 'student' && studentNumber !== undefined
        ? studentNumber.trim()
        : currentStudentNumber;
      const studentNumberChanged = lookup.role === 'student'
        && targetStudentNumber !== currentStudentNumber;

      if (lookup.role === 'student' && studentNumber !== undefined) {
        if (!/^\d{10}$/.test(targetStudentNumber)) {
          return res.status(400).json({
            success: false,
            message: 'A valid 10-digit Student ID Number is required'
          });
        }
        if (username !== undefined && username.trim() !== targetStudentNumber) {
          return res.status(400).json({
            success: false,
            message: 'Student username must match the Student ID Number'
          });
        }
        if (studentNumberChanged) {
          const duplicateStudentId = await findAccountByIdentifier(
            targetStudentNumber,
            ['username', 'institutionId', 'studentNumber']
          );
          if (duplicateStudentId.ambiguous || (
            duplicateStudentId.account &&
            String(duplicateStudentId.account._id) !== String(existingUser._id)
          )) {
            return res.status(409).json({
              success: false,
              message: 'Student ID Number already exists'
            });
          }
        }
      }

      if (email !== undefined || studentNumberChanged) {
        const requestedEmail = email !== undefined
          ? email
          : `${targetStudentNumber}@student.buksu.edu.ph`;
        const normalizedEmail = normalizeInstitutionalEmail(requestedEmail);
        if (!isInstitutionalEmail(normalizedEmail)) {
          return res.status(400).json({ success: false, message: 'A valid BukSU institutional email is required' });
        }
        if (existingUser.role === 'student') {
          const identity = resolveStudentInstitutionIdentity({
            email: normalizedEmail,
            studentNumber: targetStudentNumber
          });
          if (identity.error) {
            return res.status(400).json({ success: false, message: identity.error });
          }
        }
        const duplicateEmail = await findAccountByIdentifier(normalizedEmail, ['email']);
        if (duplicateEmail.ambiguous || (
          duplicateEmail.account &&
          String(duplicateEmail.account._id) !== String(existingUser._id)
        )) {
          return res.status(409).json({ success: false, message: 'Institutional email already exists' });
        }
        updates.email = normalizedEmail;
      }

      if (
        lookup.role === req.user.role &&
        String(req.user.userId) === String(userId) &&
        accountStatus !== undefined &&
        accountStatus !== 'active'
      ) {
        return res.status(400).json({ success: false, message: 'Administrators cannot disable their own account' });
      }

      if (role !== undefined && role !== lookup.role) {
        return res.status(400).json({
          success: false,
          message: 'Account roles cannot be changed. Create a new account in the correct role collection.'
        });
      }

      if (
        lookup.role === 'student' &&
        username !== undefined &&
        username.trim() !== targetStudentNumber
      ) {
        return res.status(400).json({
          success: false,
          message: 'Student username must match the Student ID Number'
        });
      }

      if (username !== undefined && lookup.role !== 'student') {
        const duplicateUsername = await findAccountByIdentifier(username.trim(), ['username']);
        if (duplicateUsername.ambiguous || (
          duplicateUsername.account &&
          String(duplicateUsername.account._id) !== String(existingUser._id)
        )) {
          return res.status(409).json({ success: false, message: 'Username already exists' });
        }
      }
      if (updates.email !== undefined) {
        if (!isValidAccountEmail(updates.email, lookup.role)) {
          return res.status(400).json({
            success: false,
            message: roleEmailDomains[lookup.role]
              ? `A valid @${roleEmailDomains[lookup.role]} email is required`
              : 'A valid email is required'
          });
        }
        const duplicateEmail = await findAccountByIdentifier(updates.email, ['email']);
        if (duplicateEmail.ambiguous || (
          duplicateEmail.account &&
          String(duplicateEmail.account._id) !== String(existingUser._id)
        )) {
          return res.status(409).json({ success: false, message: 'Email already exists' });
        }
      }

      const user = existingUser;
      const normalizedValues = { firstName, lastName, email, studentNumber, employeeId, department };
      if (lookup.role === 'student') {
        user.personalInformation = user.personalInformation || {};
        if (studentNumber !== undefined) {
          user.institutionId = targetStudentNumber;
          user.username = targetStudentNumber;
        }
        if (firstName !== undefined) {
          user.personalInformation.firstName = firstName.trim();
          user.firstName = firstName.trim();
        }
        if (lastName !== undefined) {
          user.personalInformation.lastName = lastName.trim();
          user.lastName = lastName.trim();
        }
      } else {
        for (const field of ['firstName', 'lastName', 'employeeId', 'department']) {
          if (normalizedValues[field] !== undefined) user[field] = normalizedValues[field].trim();
        }
      }
      if (updates.email !== undefined) {
        user.email = updates.email;
        if (lookup.role === 'student') {
          user.contactInformation = user.contactInformation || {};
          user.contactInformation.institutionalEmail = updates.email;
        }
      }
      if (username !== undefined && lookup.role !== 'student') user.username = username.trim();
      if (accountStatus !== undefined) user.accountStatus = accountStatus;
      await user.save();

      if (password !== undefined) {
        const AccountModel = getAccountModel(lookup.role);
        const passwordHash = await bcrypt.hash(password, 12);
        const updateResult = await AccountModel.updateOne(
          { _id: user._id },
          { $set: { passwordHash } }
        );
        if (updateResult.matchedCount !== 1) {
          throw new Error('Updated account was not found while saving its password');
        }

        const savedAccount = await AccountModel.findById(user._id).select('+passwordHash');
        if (!savedAccount?.passwordHash || !(await bcrypt.compare(password, savedAccount.passwordHash))) {
          throw new Error('Password update could not be verified in account storage');
        }
      }

      await AuditLog.create({
        userId: req.user.userId,
        userRole: req.user.role,
        userModel: getAuditActorModel(req.user.role),
        action: 'USER_UPDATED',
        targetType: 'user',
        targetId: user._id,
        details: { username: user.username, role: user.role, accountStatus: user.accountStatus, userId: user._id }
      });

      return res.json({
        success: true,
        message: 'User updated successfully',
        data: { user: toSafeUser(user) }
      });
    } catch (error) {
      if (error?.code === 11000 && (error.keyPattern?.username || error.keyPattern?.institutionId)) {
        return res.status(409).json({
          success: false,
          message: error.keyPattern?.institutionId
            ? 'Student ID Number already exists'
            : 'Username already exists'
        });
      }
      console.error('Error updating user:', error);
      return res.status(500).json({ success: false, message: 'Server error' });
    }
  }
);

router.put(
  '/:userId/statuses',
  authenticateToken,
  authorizeRoles('admin', 'superadmin'),
  authorizePermission('manage_users'),
  async (req, res) => {
    try {
      const { userId } = req.params;
      const body = req.body || {};
      const unsupportedFields = Object.keys(body).filter(
        (field) => field !== 'accountStatus'
      );

      if (unsupportedFields.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Only accountStatus may be updated'
        });
      }

      const { accountStatus } = body;

      if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid user ID'
        });
      }

      if (!validAccountStatuses.includes(accountStatus)) {
        return res.status(400).json({
          success: false,
          message: 'accountStatus must be one of active, inactive, or suspended'
        });
      }

      const targetRole = req.query.role;
      if (targetRole !== undefined && !validRoles.includes(targetRole)) {
        return res.status(400).json({ success: false, message: 'role must be one of student, faculty, admin, or superadmin' });
      }
      if (targetRole && !canManageRole(req.user.role, targetRole)) {
        return res.status(403).json({ success: false, message: 'You cannot manage accounts for this role' });
      }
      const lookup = targetRole
        ? { account: await getAccountModel(targetRole).findById(userId), role: targetRole, ambiguous: false }
        : await findAccountByIdAcrossRoles(userId);
      if (lookup.ambiguous) {
        return res.status(409).json({ success: false, message: 'This ID exists in multiple role collections. Specify the account role.' });
      }
      const user = lookup.account;
      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }
      if (!canManageRole(req.user.role, lookup.role)) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }
      if (user.role !== lookup.role) {
        return res.status(409).json({ success: false, message: 'Account role does not match its role-specific collection' });
      }
      if (
        lookup.role === req.user.role &&
        String(req.user.userId) === String(userId) &&
        accountStatus !== 'active'
      ) {
        return res.status(400).json({
          success: false,
          message: 'Administrators cannot disable their own account'
        });
      }

      user.accountStatus = accountStatus;
      await user.save();

      await AuditLog.create({
        userId: req.user.userId,
        userRole: req.user.role,
        userModel: getAuditActorModel(req.user.role),
        action: 'USER_STATUS_UPDATED',
        targetType: 'user',
        targetId: user._id,
        details: {
          username: user.username,
          role: user.role,
          accountStatus: user.accountStatus,
          userId: user._id
        }
      });

      res.json({
        success: true,
        message: 'User status updated successfully',
        data: {
          user: toSafeUser(user)
        }
      });
    } catch (error) {
      console.error('Error updating user status:', error);

      res.status(500).json({
        success: false,
        message: 'Server error'
      });
    }
  }
);

module.exports = router;
