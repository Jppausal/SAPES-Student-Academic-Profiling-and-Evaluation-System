const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const { getAccountModelName } = require('./accountCollections');
const { lookupIpGeolocation } = require('./ipGeolocation');

const GEO_ENRICHED_ACTIONS = new Set([
  'USER_LOGIN',
  'USER_LOGOUT',
  'LOGIN_RATE_LIMITED',
  'TRANSACTION_RATE_LIMITED',
  'INJECTION_ATTEMPT_BLOCKED',
  'PASSWORD_BREACH_BLOCKED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET'
]);

/**
 * Safely records an audit log entry in MongoDB without interrupting caller execution on error.
 * Automatically enriches security-relevant events with IP geolocation metadata when enabled.
 */
async function recordAuditLog({
  userId,
  userRole,
  userModel,
  action,
  targetType = 'account',
  targetId = null,
  details = {}
}) {
  try {
    if (!userRole || !action) {
      return null;
    }

    const isSystemActor = userRole === 'system';
    const resolvedModel = isSystemActor ? 'System' : (userModel || getAccountModelName(userRole));
    if (!resolvedModel) {
      return null;
    }

    const safeUserId = mongoose.isValidObjectId(userId) ? userId : null;
    const safeTargetId = mongoose.isValidObjectId(targetId) ? targetId : safeUserId;

    if (!isSystemActor && !safeUserId) {
      return null;
    }

    const trimmedAction = String(action).trim();
    const enrichedDetails = details && typeof details === 'object' ? { ...details } : {};

    if (GEO_ENRICHED_ACTIONS.has(trimmedAction) && !enrichedDetails.geo) {
      const candidateIp = typeof enrichedDetails.ip === 'string' && enrichedDetails.ip.trim()
        ? enrichedDetails.ip.trim()
        : (typeof enrichedDetails.deviceInfo?.ip === 'string' ? enrichedDetails.deviceInfo.ip.trim() : '');

      if (candidateIp) {
        try {
          const geo = await lookupIpGeolocation(candidateIp);
          if (geo?.resolved) {
            enrichedDetails.geo = {
              resolvedIp: geo.resolvedIp,
              isLocalFallback: Boolean(geo.isLocalFallback),
              city: geo.city,
              region: geo.region,
              country: geo.country,
              countryCode: geo.countryCode,
              flag: geo.flag,
              isp: geo.isp,
              asn: geo.asn,
              timezone: geo.timezone,
              summary: geo.summary,
              riskLevel: geo.riskLevel,
              riskLabel: geo.riskLabel
            };
          }
        } catch {
          // Never block audit logging on geolocation lookup errors
        }
      }
    }

    return await AuditLog.create({
      userId: safeUserId,
      userRole,
      userModel: resolvedModel,
      action: trimmedAction,
      targetType: String(targetType).trim(),
      targetId: safeTargetId,
      details: enrichedDetails
    });
  } catch (error) {
    console.error('AuditLog recording error (non-fatal):', error.message);
    return null;
  }
}

module.exports = {
  recordAuditLog
};
