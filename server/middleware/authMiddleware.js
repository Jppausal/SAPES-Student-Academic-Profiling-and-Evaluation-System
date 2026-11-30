const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { getAccountModel } = require('../utils/accountCollections');

const ROLES = new Set(['admin', 'faculty', 'student', 'superadmin']);

const authenticateToken = async (req, res, next) => {
  const authorization = req.headers.authorization;
  const [scheme, token, ...extraParts] = authorization
    ? authorization.trim().split(/\s+/)
    : [];

  if (
    scheme?.toLowerCase() !== 'bearer' ||
    !token ||
    extraParts.length > 0
  ) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required'
    });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (
      !payload
      || payload.tokenType !== 'access'
      || typeof payload.userId !== 'string'
      || !payload.userId
      || !ROLES.has(payload.role)
    ) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }

    // Enforce live accountStatus check against MongoDB when DB is connected
    if (mongoose.connection?.readyState === 1) {
      const AccountModel = getAccountModel(payload.role);
      if (AccountModel) {
        const account = await AccountModel.findById(payload.userId).select('accountStatus').lean();
        if (!account) {
          return res.status(401).json({ success: false, message: 'Account no longer exists' });
        }
        if (account.accountStatus !== 'active') {
          return res.status(403).json({ success: false, message: 'Account is inactive or suspended' });
        }
      }
    }

    req.user = payload;
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired token'
    });
  }
};

module.exports = authenticateToken;
