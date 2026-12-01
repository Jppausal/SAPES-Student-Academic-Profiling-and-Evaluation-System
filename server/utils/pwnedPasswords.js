const crypto = require('node:crypto');
const mongoose = require('mongoose');
const SystemSettings = require('../models/SystemSettings');
const { readSettings } = require('./systemSettings');
const { recordAuditLog } = require('./auditLogger');
const { parseDeviceInfo } = require('./deviceInfo');
const { getAccountModelName } = require('./accountCollections');

const HIBP_RANGE_API_BASE = 'https://api.pwnedpasswords.com/range';
const DEFAULT_TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const USER_AGENT = 'SAPES-BukSU-Security-Guard/1.0';

// Short-lived in-memory cache keyed by 5-char uppercase SHA-1 prefix.
// Never stores plaintext passwords or full hashes.
const prefixRangeCache = new Map();

function clearPwnedCache() {
  prefixRangeCache.clear();
}

/**
 * Computes the uppercase SHA-1 hash of a password and splits it into:
 *  - prefix: first 5 hex characters (transmitted to HIBP via k-anonymity)
 *  - suffix: remaining 35 hex characters (compared strictly locally)
 */
function computeSha1PrefixSuffix(password) {
  if (typeof password !== 'string' || !password.length) {
    throw new TypeError('Password must be a non-empty string');
  }
  const sha1 = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  return {
    sha1,
    prefix: sha1.slice(0, 5),
    suffix: sha1.slice(5)
  };
}

/**
 * Parses a Have I Been Pwned range API response body (`SUFFIX:COUNT` per line).
 * Ignores padded dummy rows where count === 0 (per Add-Padding spec).
 */
function parseRangeResponse(bodyText, targetSuffix) {
  if (typeof bodyText !== 'string' || !bodyText.trim()) {
    return { pwned: false, count: 0, rangeEntries: 0 };
  }
  const normalizedTarget = typeof targetSuffix === 'string' ? targetSuffix.toUpperCase() : '';
  const lines = bodyText.split(/\r?\n/);
  let rangeEntries = 0;
  let matchedCount = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    rangeEntries += 1;

    const suffix = line.slice(0, colonIdx).trim().toUpperCase();
    const count = Number.parseInt(line.slice(colonIdx + 1).trim(), 10);
    if (!Number.isFinite(count) || count <= 0) continue;

    if (normalizedTarget && suffix === normalizedTarget) {
      matchedCount = count;
    }
  }

  return {
    pwned: matchedCount > 0,
    count: matchedCount,
    rangeEntries
  };
}

function getCachedRange(prefix) {
  const entry = prefixRangeCache.get(prefix);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    prefixRangeCache.delete(prefix);
    return null;
  }
  return entry.body;
}

function setCachedRange(prefix, body) {
  if (prefixRangeCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = prefixRangeCache.keys().next().value;
    if (oldestKey) prefixRangeCache.delete(oldestKey);
  }
  prefixRangeCache.set(prefix, {
    body,
    expiresAt: Date.now() + CACHE_TTL_MS
  });
}

async function isHibpEnabled() {
  // Avoid Mongoose 10s query buffering when DB is disconnected and SystemSettings.findById is not mocked.
  const isDbConnected = mongoose.connection?.readyState === 1;
  const isMocked = Boolean(SystemSettings.findById && SystemSettings.findById.mock);
  if (!isDbConnected && !isMocked) {
    return true;
  }
  try {
    const settings = await readSettings();
    return settings?.integrations?.hibpPwnedPasswords?.enabled !== false;
  } catch {
    return true;
  }
}

/**
 * Queries the Have I Been Pwned Pwned Passwords API using k-anonymity + Add-Padding.
 * Fails open on network errors or timeouts so users are never locked out during outages.
 *
 * @param {string} password
 * @param {Object} [options]
 * @param {boolean} [options.bypassSettingCheck=false]
 * @param {boolean} [options.bypassCache=false]
 * @param {boolean} [options.allowInTest=false]
 * @param {number} [options.timeoutMs=4500]
 * @param {typeof fetch} [options.fetchImpl]
 */
async function checkPwnedPassword(password, options = {}) {
  const {
    bypassSettingCheck = false,
    bypassCache = false,
    allowInTest = process.env.HIBP_ALLOW_IN_TEST === 'true',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch
  } = options;

  if (typeof password !== 'string' || !password.length) {
    return {
      checked: false,
      enabled: true,
      pwned: false,
      count: 0,
      prefix: '',
      maskedSuffix: '',
      rangeEntries: 0,
      padded: true,
      cached: false,
      failOpen: false,
      responseTimeMs: 0,
      reason: 'Empty password provided.'
    };
  }

  if (!bypassSettingCheck) {
    const enabled = await isHibpEnabled();
    if (!enabled) {
      return {
        checked: false,
        enabled: false,
        pwned: false,
        count: 0,
        prefix: '',
        maskedSuffix: '',
        rangeEntries: 0,
        padded: true,
        cached: false,
        failOpen: false,
        responseTimeMs: 0,
        reason: 'Have I Been Pwned check is disabled in App Settings.'
      };
    }
  }

  const { prefix, suffix } = computeSha1PrefixSuffix(password);
  const maskedSuffix = `${'•'.repeat(31)}${suffix.slice(-4)}`;

  // Avoid unexpected outbound network requests in unrelated unit tests unless explicitly enabled or fetchImpl injected.
  const isRunningUnderNodeTest = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (isRunningUnderNodeTest && !allowInTest && fetchImpl === globalThis.fetch) {
    return {
      checked: false,
      enabled: true,
      pwned: false,
      count: 0,
      prefix,
      maskedSuffix,
      rangeEntries: 0,
      padded: true,
      cached: false,
      failOpen: true,
      responseTimeMs: 0,
      reason: 'Skipped outbound HIBP call in test environment.'
    };
  }

  const startTime = Date.now();

  if (!bypassCache) {
    const cachedBody = getCachedRange(prefix);
    if (cachedBody !== null) {
      const parsed = parseRangeResponse(cachedBody, suffix);
      return {
        checked: true,
        enabled: true,
        pwned: parsed.pwned,
        count: parsed.count,
        prefix,
        maskedSuffix,
        rangeEntries: parsed.rangeEntries,
        padded: true,
        cached: true,
        failOpen: false,
        responseTimeMs: Date.now() - startTime,
        source: 'hibp-k-anonymity'
      };
    }
  }

  try {
    const response = await fetchImpl(`${HIBP_RANGE_API_BASE}/${prefix}`, {
      method: 'GET',
      headers: {
        'Add-Padding': 'true',
        'User-Agent': USER_AGENT,
        Accept: 'text/plain'
      },
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });

    const elapsed = Date.now() - startTime;

    if (!response.ok) {
      return {
        checked: false,
        enabled: true,
        pwned: false,
        count: 0,
        prefix,
        maskedSuffix,
        rangeEntries: 0,
        padded: true,
        cached: false,
        failOpen: true,
        responseTimeMs: elapsed,
        httpStatus: response.status,
        reason: `HIBP API responded with HTTP ${response.status}; failing open.`
      };
    }

    const bodyText = await response.text();
    setCachedRange(prefix, bodyText);
    const parsed = parseRangeResponse(bodyText, suffix);

    return {
      checked: true,
      enabled: true,
      pwned: parsed.pwned,
      count: parsed.count,
      prefix,
      maskedSuffix,
      rangeEntries: parsed.rangeEntries,
      padded: true,
      cached: false,
      failOpen: false,
      responseTimeMs: elapsed,
      httpStatus: response.status,
      source: 'hibp-k-anonymity'
    };
  } catch (error) {
    return {
      checked: false,
      enabled: true,
      pwned: false,
      count: 0,
      prefix,
      maskedSuffix,
      rangeEntries: 0,
      padded: true,
      cached: false,
      failOpen: true,
      responseTimeMs: Date.now() - startTime,
      reason: `Unable to reach Have I Been Pwned API (${error.message}); failing open.`
    };
  }
}

/**
 * Live connectivity probe for Admin Settings -> Test Connection.
 * Queries known range prefix `5BAA6` (SHA-1 prefix of "password") with Add-Padding enabled.
 */
async function verifyHibpConnectivity(options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = 6000 } = options;
  const startTime = Date.now();
  const probePrefix = '5BAA6';
  const expectedSuffix = '1E4C9B93F3F0682250B6CF8331B7EE68FD8';

  try {
    const response = await fetchImpl(`${HIBP_RANGE_API_BASE}/${probePrefix}`, {
      method: 'GET',
      headers: {
        'Add-Padding': 'true',
        'User-Agent': USER_AGENT,
        Accept: 'text/plain'
      },
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });
    const elapsed = Date.now() - startTime;

    if (!response.ok) {
      return {
        valid: false,
        status: 'rejected',
        message: `Have I Been Pwned API returned HTTP ${response.status}.`,
        details: {
          provider: 'Have I Been Pwned (Pwned Passwords)',
          responseTimeMs: elapsed,
          httpStatus: response.status
        }
      };
    }

    const bodyText = await response.text();
    const parsed = parseRangeResponse(bodyText, expectedSuffix);

    if (parsed.rangeEntries === 0) {
      return {
        valid: false,
        status: 'rejected',
        message: 'Have I Been Pwned API returned an unexpected empty range response.',
        details: {
          provider: 'Have I Been Pwned (Pwned Passwords)',
          responseTimeMs: elapsed,
          httpStatus: response.status
        }
      };
    }

    return {
      valid: true,
      status: 'connected',
      message: `Have I Been Pwned k-anonymity API verified (${parsed.rangeEntries.toLocaleString()} padded range hashes in ${elapsed}ms).`,
      details: {
        provider: 'Have I Been Pwned (Pwned Passwords)',
        responseTimeMs: elapsed,
        httpStatus: response.status
      }
    };
  } catch (error) {
    return {
      valid: false,
      status: 'network_error',
      message: `Unable to reach Have I Been Pwned API: ${error.message}`,
      details: {
        provider: 'Have I Been Pwned (Pwned Passwords)',
        responseTimeMs: Date.now() - startTime
      }
    };
  }
}

/**
 * Formats a clear, user-facing rejection message for a breached password.
 */
function formatBreachErrorMessage(count) {
  const formattedCount = Number(count || 0).toLocaleString('en-US');
  return `This password has appeared in ${formattedCount} known data ${count === 1 ? 'breach' : 'breaches'} (Have I Been Pwned). Please choose a stronger, unique password.`;
}

/**
 * Reusable controller guard: verifies a candidate password against HIBP and logs
 * a security audit event (`PASSWORD_BREACH_BLOCKED`) whenever a breached password is rejected.
 * Never logs or persists plaintext passwords — only the non-sensitive 5-char SHA-1 prefix and breach count.
 */
async function enforcePasswordNotBreached({
  password,
  req,
  actor = {},
  context = 'password_update',
  options = {}
}) {
  const result = await checkPwnedPassword(password, options);
  if (!result.pwned) {
    return { blocked: false, result };
  }

  const userRole = actor.role || req?.user?.role || 'system';
  const userId = actor.userId || req?.user?.userId || null;
  const userModel = actor.userModel || (userRole === 'system' ? 'System' : getAccountModelName(userRole));
  const deviceInfo = req ? parseDeviceInfo(req) : null;

  await recordAuditLog({
    userId,
    userRole,
    userModel,
    action: 'PASSWORD_BREACH_BLOCKED',
    targetType: actor.targetType || 'account',
    targetId: actor.targetId || userId || null,
    details: {
      context,
      endpoint: req?.originalUrl || req?.path || '',
      sha1Prefix: result.prefix,
      breachCount: result.count,
      kAnonymity: true,
      padded: true,
      ...(deviceInfo ? { deviceInfo, ip: deviceInfo.ip } : {})
    }
  });

  return {
    blocked: true,
    status: 400,
    result,
    payload: {
      success: false,
      code: 'PASSWORD_BREACHED',
      breachCount: result.count,
      sha1Prefix: result.prefix,
      message: formatBreachErrorMessage(result.count)
    }
  };
}

module.exports = {
  HIBP_RANGE_API_BASE,
  computeSha1PrefixSuffix,
  parseRangeResponse,
  checkPwnedPassword,
  verifyHibpConnectivity,
  formatBreachErrorMessage,
  enforcePasswordNotBreached,
  clearPwnedCache
};
