/**
 * Sets defense-in-depth HTTP security headers to mitigate XSS, clickjacking,
 * MIME-type sniffing, and unsafe framing across all API responses.
 */
function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
  );
  res.setHeader('X-XSS-Protection', '0');

  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  return next();
}

/**
 * Builds an environment-aware CORS configuration restricting cross-origin access
 * to trusted frontend origins when CLIENT_ORIGIN is configured.
 */
function buildCorsOptions() {
  const rawOrigins = process.env.CLIENT_ORIGIN || '';
  const allowedOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.length === 0) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('CLIENT_ORIGIN must be explicitly configured when NODE_ENV=production.');
    }
    return {
      origin: true,
      credentials: true
    };
  }

  const allowedSet = new Set(allowedOrigins);
  return {
    origin(origin, callback) {
      if (!origin || allowedSet.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS policy'));
    },
    credentials: true
  };
}

module.exports = {
  securityHeaders,
  buildCorsOptions
};
