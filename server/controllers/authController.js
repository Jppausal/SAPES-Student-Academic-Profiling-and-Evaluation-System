const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const Student = require('../models/Student');
const authenticateToken = require('../middleware/authMiddleware');
const verifyHuman = require('../middleware/recaptcha');
const { sendPasswordResetCode } = require('../utils/email');
const {
  findAccountByGoogleId,
  findAccountByIdentifier,
  getAccountModel,
  getAccountModelName
} = require('../utils/accountCollections');
const { parseDeviceInfo } = require('../utils/deviceInfo');
const { releaseAllUserLocks } = require('../utils/lockManager');
const { recordAuditLog } = require('../utils/auditLogger');
const { getGoogleClientId } = require('../utils/systemSettings');
const {
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures
} = require('../middleware/loginRateLimiter');
const {
  passwordResetRequestLimiter,
  passwordResetVerifyLimiter,
  changePasswordLimiter,
  passwordBreachCheckLimiter
} = require('../middleware/transactionRateLimiter');
const {
  checkPwnedPassword,
  enforcePasswordNotBreached
} = require('../utils/pwnedPasswords');

const router = express.Router();
const GOOGLE_ALLOWED_DOMAINS = new Set([
  'buksu.edu.ph',
  'student.buksu.edu.ph',
  'faculty.buksu.edu.ph'
]);
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const ROLE_EMAIL_DOMAINS = {
  student: 'student.buksu.edu.ph',
  faculty: 'faculty.buksu.edu.ph'
};
const TECHNOLOGY_PROGRAMS = [
  { name: 'Bachelor of Information Technology', code: 'BSIT' },
  { name: 'Entertainment and Multimedia Computing', code: 'BSEMC' },
  { name: 'Electronics', code: 'BSELEX' },
  { name: 'Food Technology', code: 'BSFT' },
  { name: 'Automotive Technology', code: 'BSAT' }
];
const RESET_WINDOW_MS = 10 * 60 * 1000;
const RESET_REQUEST_INTERVAL_MS = 60 * 1000;
const resetCodeHash = (code) => crypto.createHash('sha256').update(code).digest('hex');

const emailMatchesRoleDomain = (email, role) => {
  const domain = ROLE_EMAIL_DOMAINS[role];
  return !domain || (
    typeof email === 'string'
    && email.trim().toLowerCase().endsWith(`@${domain}`)
  );
};

const getGoogleName = (payload) => {
  const parts = typeof payload.name === 'string'
    ? payload.name.trim().split(/\s+/).filter(Boolean)
    : [];
  const givenName = typeof payload.given_name === 'string' ? payload.given_name.trim() : '';
  const firstName = givenName || parts.shift() || '';
  if (givenName) {
    const index = parts.findIndex((part) => part.toLowerCase() === givenName.toLowerCase());
    if (index >= 0) parts.splice(0, index + 1);
  }
  const lastName = typeof payload.family_name === 'string'
    ? payload.family_name.trim()
    : parts.join(' ');
  return { firstName, lastName };
};

const getDefaultStudentEnrollment = () => {
  const program = TECHNOLOGY_PROGRAMS[crypto.randomInt(TECHNOLOGY_PROGRAMS.length)];
  const yearLevel = crypto.randomInt(1, 5);
  const section = String.fromCharCode(65 + crypto.randomInt(3));
  return {
    program,
    yearLevel,
    section: `${program.code}-${yearLevel}${section}`
  };
};

const safeUser = (user) => ({
  id: user._id || user.id || user.userId,
  username: user.username,
  role: user.role,
  firstName: user.firstName || user.personalInformation?.firstName || '',
  lastName: user.lastName || user.personalInformation?.lastName || '',
  email: user.email || '',
  employeeId: user.employeeId || '',
  department: user.department || '',
  ...(user.role === 'faculty'
    ? {
        designation: user.designation || 'Verified enrollment officer',
        departmentCode: user.departmentCode || '',
        isVerifiedEnrollmentOfficer: Boolean(user.isVerifiedEnrollmentOfficer)
      }
    : {}),
  ...((user.studentNumber || user.institutionId)
    ? { studentNumber: user.studentNumber || user.institutionId }
    : {})
});

const createApplicationToken = (user) => {
  const sessionUser = safeUser(user);
  return jwt.sign(
    {
      tokenType: 'access',
      ...sessionUser,
      id: String(sessionUser.id),
      userId: String(sessionUser.id)
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );
};

router.post('/sessions', checkLoginRateLimit, verifyHuman, async (req, res) => {
  try {
    const { email, username, password } = req.body || {};
    const loginIdentifierInput = email ?? username;
    if (typeof loginIdentifierInput !== 'string' || !loginIdentifierInput.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, message: 'Email/username and password are required' });
    }

    const loginIdentifier = loginIdentifierInput.trim();
    const { account, role, ambiguous } = await findAccountByIdentifier(
      loginIdentifier,
      ['email', 'username', 'institutionId', 'studentNumber'],
      '+passwordHash'
    );
    if (ambiguous) {
      return res.status(409).json({
        success: false,
        message: 'This login identifier matches multiple accounts. Contact an administrator.'
      });
    }
    if (!account) {
      await recordLoginFailure(loginIdentifier, req.ip, req);
      return res.status(401).json({ success: false, message: 'Invalid username or password' });
    }
    if (account.role && account.role !== role) {
      return res.status(403).json({
        success: false,
        message: 'Account role does not match its role-specific collection'
      });
    }
    account.role = role;
    if (
      !emailMatchesRoleDomain(account.email, role)
      || (loginIdentifier.includes('@') && !emailMatchesRoleDomain(loginIdentifier, role))
    ) {
      const requiredDomain = ROLE_EMAIL_DOMAINS[role];
      const message = requiredDomain
        ? `${role} accounts must use an @${requiredDomain} email address`
        : 'Account email does not match its assigned role';
      return res.status(403).json({ success: false, message });
    }
    if (account.accountStatus !== 'active') {
      return res.status(403).json({ success: false, message: 'Account is not active' });
    }

    const passwordMatch = await bcrypt.compare(password, account.passwordHash).catch(() => false);
    const legacyPasswordMatch = !passwordMatch && account.passwordHash === password;
    if (!passwordMatch && !legacyPasswordMatch) {
      await recordLoginFailure(loginIdentifier, req.ip, req);
      return res.status(401).json({ success: false, message: 'Invalid username or password' });
    }
    if (legacyPasswordMatch) account.passwordHash = await bcrypt.hash(password, 12);

    clearLoginFailures(loginIdentifier, req.ip);

    account.lastLoginAt = new Date();
    await account.save();

    const deviceInfo = parseDeviceInfo(req);
    await recordAuditLog({
      userId: account._id,
      userRole: role,
      userModel: getAccountModelName(role),
      action: 'USER_LOGIN',
      targetType: 'session',
      targetId: account._id,
      details: {
        method: 'password',
        browser: deviceInfo.browser,
        os: deviceInfo.os,
        ip: deviceInfo.ip,
        summary: deviceInfo.summary
      }
    });

    return res.json({
      success: true,
      message: 'Login successful',
      token: createApplicationToken(account),
      user: safeUser(account)
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.delete('/sessions', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded && decoded.userId && decoded.role) {
        // Backend Shrinking Phase: release any active record locks held by this user upon logout
        await releaseAllUserLocks(decoded.userId, decoded.role, req);

        const deviceInfo = parseDeviceInfo(req);
        await recordAuditLog({
          userId: decoded.userId,
          userRole: decoded.role,
          userModel: getAccountModelName(decoded.role),
          action: 'USER_LOGOUT',
          targetType: 'session',
          targetId: decoded.userId,
          details: {
            method: 'manual',
            browser: deviceInfo.browser,
            os: deviceInfo.os,
            ip: deviceInfo.ip,
            summary: deviceInfo.summary
          }
        });
      }
    }
  } catch {
    // Gracefully ignore invalid/expired tokens on logout
  }
  return res.json({ success: true, message: 'Logout successful' });
});

// Live privacy-preserving HIBP k-anonymity password breach pre-check (never stores or logs plaintext password)
router.post('/passwords/check-breach', passwordBreachCheckLimiter, async (req, res) => {
  try {
    const { password } = req.body || {};
    if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
      return res.status(400).json({
        success: false,
        message: 'Password must be between 8 and 256 characters.'
      });
    }

    const result = await checkPwnedPassword(password);
    return res.json({
      success: true,
      data: {
        checked: result.checked,
        enabled: result.enabled,
        pwned: result.pwned,
        count: result.count,
        prefix: result.prefix,
        rangeEntries: result.rangeEntries,
        padded: result.padded,
        cached: result.cached,
        failOpen: result.failOpen,
        responseTimeMs: result.responseTimeMs
      }
    });
  } catch (error) {
    console.error('HIBP password breach pre-check error:', error);
    return res.status(500).json({ success: false, message: 'Unable to check password breach status.' });
  }
});

router.post('/passwords', authenticateToken, changePasswordLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters long.'
      });
    }

    const AccountModel = getAccountModel(req.user.role);
    if (!AccountModel) {
      return res.status(400).json({ success: false, message: 'Invalid user account role.' });
    }

    const account = await AccountModel.findById(req.user.userId).select('+passwordHash');
    if (!account || account.accountStatus !== 'active') {
      return res.status(401).json({ success: false, message: 'Account no longer exists or is inactive.' });
    }

    // Verify current password if account has an existing password
    if (account.passwordHash) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({ success: false, message: 'Current password is required.' });
      }

      let passwordValid = false;
      try {
        passwordValid = await bcrypt.compare(currentPassword, account.passwordHash);
      } catch {
        passwordValid = false;
      }

      if (!passwordValid && account.passwordHash === currentPassword) {
        passwordValid = true;
      }

      if (!passwordValid) {
        return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
      }

      if (currentPassword === newPassword) {
        return res.status(400).json({
          success: false,
          message: 'New password must be different from your current password.'
        });
      }
    }

    const breachCheck = await enforcePasswordNotBreached({
      password: newPassword,
      req,
      actor: {
        userId: account._id,
        role: req.user.role,
        userModel: getAccountModelName(req.user.role),
        targetType: 'account',
        targetId: account._id
      },
      context: 'in_session_password_change'
    });
    if (breachCheck.blocked) {
      return res.status(breachCheck.status).json(breachCheck.payload);
    }

    account.passwordHash = await bcrypt.hash(newPassword, 12);
    account.passwordResetCodeHash = undefined;
    account.passwordResetExpiresAt = undefined;
    account.passwordResetAttempts = 0;
    await account.save();

    await require('../models/AuditLog').create({
      userId: account._id,
      userRole: req.user.role,
      userModel: getAccountModelName(req.user.role),
      action: 'PASSWORD_CHANGED',
      targetType: 'account',
      targetId: account._id,
      details: { reason: 'User initiated in-session password change' }
    });

    return res.json({
      success: true,
      message: 'Your password has been changed successfully.'
    });
  } catch (error) {
    console.error('In-session password change error:', error);
    return res.status(500).json({ success: false, message: 'Unable to update password. Please try again.' });
  }
});

router.get('/settings', authenticateToken, async (req, res) => {
  try {
    const AccountModel = getAccountModel(req.user.role);
    if (!AccountModel) return res.status(403).json({ success: false, message: 'Unsupported account role' });
    const user = await AccountModel.findById(req.user.userId).select('notificationPreferences').lean();
    return res.json({
      success: true,
      data: {
        notificationPreferences: {
          profileAndAcademicUpdates: user?.notificationPreferences?.profileAndAcademicUpdates ?? true,
          emailAlerts: user?.notificationPreferences?.emailAlerts ?? true,
          securityAlerts: user?.notificationPreferences?.securityAlerts ?? true
        }
      }
    });
  } catch (error) {
    console.error('User settings read failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to load user settings' });
  }
});

router.put('/settings', authenticateToken, async (req, res) => {
  try {
    const AccountModel = getAccountModel(req.user.role);
    if (!AccountModel) return res.status(403).json({ success: false, message: 'Unsupported account role' });

    const incoming = req.body?.notificationPreferences;
    if (!incoming || typeof incoming !== 'object') {
      return res.status(400).json({ success: false, message: 'Notification preferences must be an object' });
    }

    const updates = {};
    if (typeof incoming.profileAndAcademicUpdates === 'boolean') {
      updates['notificationPreferences.profileAndAcademicUpdates'] = incoming.profileAndAcademicUpdates;
    }
    if (typeof incoming.emailAlerts === 'boolean') {
      updates['notificationPreferences.emailAlerts'] = incoming.emailAlerts;
    }
    if (typeof incoming.securityAlerts === 'boolean') {
      updates['notificationPreferences.securityAlerts'] = incoming.securityAlerts;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'At least one notification preference boolean must be provided' });
    }

    const updated = await AccountModel.findByIdAndUpdate(
      req.user.userId,
      { $set: updates },
      { new: true, runValidators: true }
    ).select('notificationPreferences').lean();

    return res.json({
      success: true,
      data: {
        notificationPreferences: {
          profileAndAcademicUpdates: updated?.notificationPreferences?.profileAndAcademicUpdates ?? true,
          emailAlerts: updated?.notificationPreferences?.emailAlerts ?? true,
          securityAlerts: updated?.notificationPreferences?.securityAlerts ?? true
        }
      }
    });
  } catch (error) {
    console.error('User settings update failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to save user settings' });
  }
});

router.post('/password-resets/requests', verifyHuman, passwordResetRequestLimiter, async (req, res) => {
  const genericResponse = { success: true, message: 'If the account is eligible, a verification code has been sent to its registered institutional email.' };
  try {
    await require('../utils/systemSettings').requireIntegration('smtp');
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    if (!username) return res.status(400).json({ success: false, message: 'Username or institution ID is required' });
    const { account } = await findAccountByIdentifier(
      username,
      ['email', 'username', 'institutionId', 'studentNumber'],
      '+passwordResetRequestedAt'
    );
    if (!account || account.accountStatus !== 'active' || !account.email) return res.json(genericResponse);
    if (account.passwordResetRequestedAt && Date.now() - account.passwordResetRequestedAt.getTime() < RESET_REQUEST_INTERVAL_MS) return res.json(genericResponse);
    const code = crypto.randomInt(100000, 1000000).toString();
    account.passwordResetCodeHash = resetCodeHash(code);
    account.passwordResetExpiresAt = new Date(Date.now() + RESET_WINDOW_MS);
    account.passwordResetAttempts = 0;
    account.passwordResetRequestedAt = new Date();
    await account.save();
    await sendPasswordResetCode(account.email, code);
    return res.json(genericResponse);
  } catch (error) {
    console.error('Password reset request error:', error);
    return res.status(503).json({ success: false, message: 'Password reset email is currently unavailable' });
  }
});

router.post('/password-resets/verifications', passwordResetVerifyLimiter, async (req, res) => {
  try {
    const { username, code } = req.body || {};
    if (typeof username !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, message: 'Username and verification code are required' });
    }
    const { account, role, ambiguous } = await findAccountByIdentifier(
      username.trim(),
      ['email', 'username', 'institutionId', 'studentNumber'],
      '+passwordResetCodeHash +passwordResetExpiresAt +passwordResetAttempts'
    );
    if (ambiguous) return res.status(400).json({ success: false, message: 'The verification code is invalid or expired' });

    const submittedHash = resetCodeHash(code);
    const hashMatches = typeof account?.passwordResetCodeHash === 'string'
      && crypto.timingSafeEqual(Buffer.from(account.passwordResetCodeHash), Buffer.from(submittedHash));
    if (
      !account
      || account.accountStatus !== 'active'
      || !hashMatches
      || !account.passwordResetExpiresAt
      || account.passwordResetExpiresAt <= new Date()
      || account.passwordResetAttempts >= 5
    ) {
      if (account) {
        account.passwordResetAttempts = (account.passwordResetAttempts || 0) + 1;
        await account.save();
      }
      return res.status(400).json({ success: false, message: 'The verification code is invalid or expired' });
    }

    const nonce = crypto.randomBytes(32).toString('hex');
    const AccountModel = getAccountModel(role);
    const verified = await AccountModel.findOneAndUpdate(
      {
        _id: account._id,
        accountStatus: 'active',
        passwordResetCodeHash: submittedHash,
        passwordResetExpiresAt: { $gt: new Date() },
        passwordResetAttempts: { $lt: 5 }
      },
      {
        $set: {
          passwordResetCodeHash: resetCodeHash(nonce),
          passwordResetExpiresAt: new Date(Date.now() + RESET_WINDOW_MS),
          passwordResetAttempts: 0
        }
      },
      { runValidators: true }
    );
    if (!verified) {
      return res.status(400).json({ success: false, message: 'The verification code is invalid or expired' });
    }
    const resetAuthorization = jwt.sign(
      { tokenType: 'password_reset', purpose: 'password_reset', userId: account._id, role, nonce },
      process.env.JWT_SECRET,
      { expiresIn: '10m' }
    );
    return res.json({ success: true, resetAuthorization });
  } catch (error) {
    console.error('Password reset verification error:', error);
    return res.status(500).json({ success: false, message: 'Unable to verify password reset code' });
  }
});

router.post('/password-resets', async (req, res) => {
  try {
    const { resetAuthorization, newPassword } = req.body || {};
    if (
      typeof resetAuthorization !== 'string'
      || typeof newPassword !== 'string'
      || newPassword.length < 8
    ) {
      return res.status(400).json({
        success: false,
        message: 'Verified reset authorization and a password of at least 8 characters are required'
      });
    }

    let authorization;
    try {
      authorization = jwt.verify(resetAuthorization, process.env.JWT_SECRET);
    } catch {
      return res.status(400).json({
        success: false,
        message: 'Password-reset verification has expired. Request a new code.'
      });
    }
    if (
      authorization.purpose !== 'password_reset'
      || !authorization.userId
      || !authorization.role
      || !authorization.nonce
    ) {
      return res.status(400).json({ success: false, message: 'Invalid password-reset verification' });
    }

    const AccountModel = getAccountModel(authorization.role);
    if (!AccountModel) return res.status(400).json({ success: false, message: 'Invalid password-reset verification' });

    const breachCheck = await enforcePasswordNotBreached({
      password: newPassword,
      req,
      actor: {
        userId: authorization.userId,
        role: authorization.role,
        userModel: getAccountModelName(authorization.role),
        targetType: 'account',
        targetId: authorization.userId
      },
      context: 'email_password_reset'
    });
    if (breachCheck.blocked) {
      return res.status(breachCheck.status).json(breachCheck.payload);
    }

    const updated = await AccountModel.findOneAndUpdate(
      {
        _id: authorization.userId,
        role: authorization.role,
        accountStatus: 'active',
        passwordResetCodeHash: resetCodeHash(authorization.nonce),
        passwordResetExpiresAt: { $gt: new Date() }
      },
      {
        $set: { passwordHash: await bcrypt.hash(newPassword, 12) },
        $unset: { passwordResetCodeHash: 1, passwordResetExpiresAt: 1 }
      },
      { runValidators: true }
    );
    if (!updated) {
      return res.status(400).json({ success: false, message: 'Password-reset verification is no longer valid' });
    }

    await recordAuditLog({
      userId: updated._id,
      userRole: authorization.role,
      userModel: getAccountModelName(authorization.role),
      action: 'PASSWORD_RESET',
      targetType: 'account',
      targetId: updated._id,
      details: { method: 'email_reset_code' }
    });

    return res.json({ success: true, message: 'Password updated. Please log in with your new password.' });
  } catch (error) {
    console.error('Password reset confirmation error:', error);
    return res.status(500).json({ success: false, message: 'Unable to update password' });
  }
});

router.get('/settings', authenticateToken, async (req, res) => {
  try {
    const AccountModel = getAccountModel(req.user.role);
    const user = await AccountModel?.findById(req.user.userId)
      .select('notificationPreferences')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'Account no longer exists' });
    return res.json({
      success: true,
      data: { notificationPreferences: user.notificationPreferences || { profileAndAcademicUpdates: true } }
    });
  } catch (error) {
    console.error('Settings lookup error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load settings' });
  }
});

router.put('/settings', authenticateToken, async (req, res) => {
  try {
    const prefs = req.body?.notificationPreferences;
    const allowedKeys = ['profileAndAcademicUpdates', 'emailAlerts', 'securityAlerts'];
    const update = {};
    if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) {
      for (const key of allowedKeys) {
        if (prefs[key] !== undefined) {
          if (typeof prefs[key] !== 'boolean') {
            return res.status(400).json({ success: false, message: `notification preference ${key} must be a boolean` });
          }
          update[`notificationPreferences.${key}`] = prefs[key];
        }
      }
    }
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ success: false, message: 'notification preference must be a boolean' });
    }
    const AccountModel = getAccountModel(req.user.role);
    const user = await AccountModel?.findByIdAndUpdate(
      req.user.userId,
      { $set: update },
      { new: true }
    ).select('notificationPreferences').lean();
    if (!user) return res.status(404).json({ success: false, message: 'Account no longer exists' });
    return res.json({
      success: true,
      data: {
        notificationPreferences: {
          profileAndAcademicUpdates: user.notificationPreferences?.profileAndAcademicUpdates ?? true,
          emailAlerts: user.notificationPreferences?.emailAlerts ?? true,
          securityAlerts: user.notificationPreferences?.securityAlerts ?? true
        }
      }
    });
  } catch (error) {
    console.error('Settings update error:', error);
    return res.status(500).json({ success: false, message: 'Unable to save settings' });
  }
});

router.get('/sessions', authenticateToken, async (req, res) => {
  return res.json({ success: true, user: safeUser(req.user) });
});

router.post('/google-identities', async (req, res) => {
  try {
    await require('../utils/systemSettings').requireIntegration('googleAuth');
    const { credential } = req.body || {};
    if (typeof credential !== 'string' || !credential) {
      return res.status(400).json({ success: false, message: 'Google credential is required' });
    }
    const clientId = await getGoogleClientId();
    if (!clientId) {
      return res.status(503).json({ success: false, message: 'Google authentication is not configured' });
    }

    let payload;
    try {
      const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: credential, audience: clientId });
      payload = ticket.getPayload();
    } catch (error) {
      console.warn('Google token verification failed:', error.message);
      return res.status(401).json({ success: false, message: 'Google account verification failed' });
    }

    if (
      !payload
      || !payload.sub
      || !payload.email
      || payload.email_verified !== true
      || !GOOGLE_ISSUERS.has(payload.iss)
      || payload.aud !== clientId
      || typeof payload.exp !== 'number'
      || payload.exp <= Math.floor(Date.now() / 1000)
      || !GOOGLE_ALLOWED_DOMAINS.has(payload.hd)
    ) {
      return res.status(401).json({ success: false, message: 'Google account verification failed' });
    }

    const email = payload.email.trim().toLowerCase();
    const studentMatch = email.match(/^(\d{10})@student\.buksu\.edu\.ph$/);
    if (email.endsWith('@student.buksu.edu.ph') && !studentMatch) {
      return res.status(403).json({
        success: false,
        message: 'Student Google account must use a 10-digit ID before @student.buksu.edu.ph'
      });
    }

    let { account, role, ambiguous } = await findAccountByGoogleId(payload.sub);
    if (ambiguous) {
      return res.status(409).json({
        success: false,
        message: 'This Google account is linked to multiple SAPES accounts. Contact an administrator.'
      });
    }

    const identityLookup = account
      ? { account, role, ambiguous: false }
      : await findAccountByIdentifier(
        email,
        ['email', 'username', 'institutionId', 'studentNumber'],
        '+passwordHash'
      );
    account = identityLookup.account;
    role = identityLookup.role;
    if (identityLookup.ambiguous) {
      return res.status(409).json({ success: false, message: 'This email matches multiple SAPES accounts.' });
    }
    if (role === 'superadmin') {
      return res.status(403).json({ success: false, message: 'Superadmin accounts must use password sign-in' });
    }

    const { firstName, lastName } = getGoogleName(payload);
    if (studentMatch) {
      const institutionId = studentMatch[1];
      if (!firstName || !lastName) {
        return res.status(403).json({ success: false, message: 'Google account must provide a first and last name' });
      }
      if (account && role !== 'student') {
        return res.status(403).json({ success: false, message: 'Student Google accounts cannot use a non-student SAPES role' });
      }

      const student = account || await Student.findOne({ institutionId });
      if (student && student.institutionId !== institutionId) {
        return res.status(403).json({ success: false, message: 'Google account does not match the linked student ID' });
      }
      account = student;
      role = 'student';
      if (account && account.accountStatus !== 'active') {
        return res.status(403).json({ success: false, message: 'Account is not active' });
      }

      if (!account) {
        const enrollment = getDefaultStudentEnrollment();
        account = await Student.create({
          username: institutionId,
          institutionId,
          email,
          passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12),
          googleId: payload.sub,
          role,
          accountStatus: 'active',
          enrollmentStatus: 'enrolled',
          yearLevel: enrollment.yearLevel,
          section: enrollment.section,
          personalInformation: { firstName, lastName },
          classification: { program: enrollment.program.name, studentType: 'regular' },
          enrollmentInformation: {
            course: enrollment.program.name,
            level: String(enrollment.yearLevel),
            yearLevel: String(enrollment.yearLevel)
          },
          academicStatus: { currentStatus: 'regular' }
        });
      } else {
        account.username = institutionId;
        account.email = email;
        account.googleId = payload.sub;
        account.personalInformation = account.personalInformation || {};
        account.personalInformation.firstName = firstName;
        account.personalInformation.lastName = lastName;
      }
    } else {
      if (!account || role === 'student') {
        return res.status(403).json({
          success: false,
          message: 'Google account must be provisioned by an administrator before sign-in'
        });
      }
      if (!emailMatchesRoleDomain(email, role)) {
        return res.status(403).json({ success: false, message: 'Google email does not match the assigned account role' });
      }
      if (account.accountStatus !== 'active') {
        return res.status(403).json({ success: false, message: 'Account is not active' });
      }
      account.googleId = payload.sub;
    }

    if (role === 'student') {
      account.contactInformation = account.contactInformation || {};
      account.contactInformation.institutionalEmail = email;
    }
    account.lastLoginAt = new Date();
    await account.save();

    const deviceInfo = parseDeviceInfo(req);
    await recordAuditLog({
      userId: account._id,
      userRole: role,
      userModel: getAccountModelName(role),
      action: 'USER_LOGIN',
      targetType: 'session',
      targetId: account._id,
      details: {
        method: 'google',
        browser: deviceInfo.browser,
        os: deviceInfo.os,
        ip: deviceInfo.ip,
        summary: deviceInfo.summary
      }
    });

    return res.json({
      success: true,
      message: 'Google login successful',
      token: createApplicationToken(account),
      user: safeUser(account)
    });
  } catch (error) {
    console.error('Google login error:', error);
    return res.status(error.status === 503 ? 503 : 500).json({ success: false, message: error.status === 503 ? error.message : 'Google login failed' });
  }
});

module.exports = router;
