const RolePermission = require('../models/RolePermission');

const DEFAULT_PERMISSIONS = {
  student: ['view_own_profile', 'edit_own_profile', 'view_own_academic_record', 'view_own_audit_logs'],
  faculty: ['view_student_records', 'submit_evaluations'],
  admin: ['manage_users', 'manage_academic_records', 'view_reports', 'export_reports'],
  superadmin: ['manage_users', 'view_audit_logs', 'manage_system_settings']
};

const authorizePermission = (permission) => async (req, res, next) => {
  try {
    let rolePermissions = null;
    try {
      rolePermissions = await RolePermission.findOne({ role: req.user?.role }).lean();
    } catch (dbErr) {
      console.warn('RolePermission DB lookup failed, falling back to DEFAULT_PERMISSIONS:', dbErr.message);
    }

    const configuredPermissions = rolePermissions?.permissions || DEFAULT_PERMISSIONS[req.user?.role] || [];
    const permissions = req.user?.role === 'student'
      ? [...new Set([...configuredPermissions, 'view_own_audit_logs'])]
      : configuredPermissions;

    if (!permissions.includes(permission)) {
      return res.status(403).json({
        success: false,
        message: 'Insufficient permissions'
      });
    }

    return next();
  } catch (error) {
    console.error('Permission check error:', error);
    return res.status(500).json({ success: false, message: 'Unable to verify permissions' });
  }
};

const authorizeAnyPermission = (...permissionsToCheck) => async (req, res, next) => {
  try {
    let rolePermissions = null;
    try {
      rolePermissions = await RolePermission.findOne({ role: req.user?.role }).lean();
    } catch (dbErr) {
      console.warn('RolePermission DB lookup failed, falling back to DEFAULT_PERMISSIONS:', dbErr.message);
    }

    const permissions = rolePermissions?.permissions || DEFAULT_PERMISSIONS[req.user?.role] || [];

    if (!permissionsToCheck.some((permission) => permissions.includes(permission))) {
      return res.status(403).json({ success: false, message: 'Insufficient permissions' });
    }

    return next();
  } catch (error) {
    console.error('Permission check error:', error);
    return res.status(500).json({ success: false, message: 'Unable to verify permissions' });
  }
};

module.exports = { authorizePermission, authorizeAnyPermission, DEFAULT_PERMISSIONS };
