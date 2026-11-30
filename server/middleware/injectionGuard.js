const jwt = require('jsonwebtoken');
const { detectInjectionPayload } = require('../utils/inputSecurity');
const { recordAuditLog } = require('../utils/auditLogger');
const { parseDeviceInfo } = require('../utils/deviceInfo');
const { getAccountModelName } = require('../utils/accountCollections');

function resolveActorFromRequest(req) {
  if (req.user?.userId && req.user?.role) {
    return { userId: req.user.userId, role: req.user.role };
  }
  try {
    const authHeader = req.headers?.authorization;
    if (authHeader && authHeader.startsWith('Bearer ') && process.env.JWT_SECRET) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.userId && decoded?.role) {
        return { userId: decoded.userId, role: decoded.role };
      }
    }
  } catch {
    // Unauthenticated or invalid JWT — log under system security actor
  }
  return { userId: null, role: 'system' };
}

/**
 * Creates a global Express middleware that blocks NoSQL query operator injection
 * ($ne, $gt, $where, $regex, $expr, etc.) and prototype pollution payloads,
 * records a high-severity audit event, and optionally triggers an emergency backup.
 *
 * @param {Object} [options]
 * @param {Function} [options.onThreatDetected] Async callback triggered on blocked attack
 */
function createInjectionGuard({ onThreatDetected } = {}) {
  return async function injectionGuard(req, res, next) {
    const targets = [
      { source: 'body', value: req.body },
      { source: 'query', value: req.query },
      { source: 'params', value: req.params }
    ];

    for (const target of targets) {
      const check = detectInjectionPayload(target.value, target.source);
      if (!check.safe) {
        const actor = resolveActorFromRequest(req);
        const deviceInfo = parseDeviceInfo(req);

        recordAuditLog({
          userId: actor.userId,
          userRole: actor.role,
          userModel: actor.role === 'system' ? 'System' : getAccountModelName(actor.role),
          action: 'INJECTION_ATTEMPT_BLOCKED',
          targetType: 'security',
          targetId: actor.userId,
          details: {
            source: target.source,
            offendingKey: check.key,
            path: check.path,
            reason: check.reason,
            endpoint: req.originalUrl || req.url,
            method: req.method,
            ip: deviceInfo.ip,
            browser: deviceInfo.browser,
            os: deviceInfo.os,
            summary: deviceInfo.summary
          }
        }).catch(() => {});

        if (typeof onThreatDetected === 'function') {
          Promise.resolve(
            onThreatDetected({
              type: 'INJECTION_ATTEMPT_BLOCKED',
              reason: `Blocked ${check.key} operator injection on ${req.method} ${req.originalUrl || req.url}`,
              ip: deviceInfo.ip,
              actor
            })
          ).catch(() => {});
        }

        return res.status(400).json({
          success: false,
          code: 'SECURITY_INJECTION_BLOCKED',
          message: 'Request rejected by security filter: prohibited query operator or unsafe key detected.'
        });
      }
    }

    return next();
  };
}

module.exports = {
  createInjectionGuard
};
