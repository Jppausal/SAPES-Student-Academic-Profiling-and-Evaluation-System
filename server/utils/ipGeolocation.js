const net = require('node:net');
const mongoose = require('mongoose');
const SystemSettings = require('../models/SystemSettings');
const { readSettings } = require('./systemSettings');

const IPWHOIS_API_BASE = 'https://ipwho.is';
const DEFAULT_TIMEOUT_MS = 3500;
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const USER_AGENT = 'SAPES-BukSU-Security-Audit/1.0';
const LOCAL_PUBLIC_CACHE_KEY = '__LOCAL_PUBLIC_EGRESS__';

// In-memory LRU-like cache for resolved IP geolocation metadata
const geoCache = new Map();

function clearGeoCache() {
  geoCache.clear();
}

/**
 * Normalizes a raw IP address (strips IPv6-mapped IPv4 prefix and trims whitespace).
 */
function normalizeIpAddress(rawIp) {
  if (typeof rawIp !== 'string') return '';
  let ip = rawIp.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

/**
 * Checks whether an IP address is loopback, link-local, or private RFC1918/ULA.
 */
function isPrivateOrLocalIp(rawIp) {
  const ip = normalizeIpAddress(rawIp);
  if (!ip) return true;
  if (ip === '::1' || ip === '127.0.0.1' || ip === 'localhost' || ip === '0.0.0.0') return true;
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) {
    return true;
  }
  const match172 = ip.match(/^172\.(\d{1,3})\./);
  if (match172) {
    const secondOctet = Number.parseInt(match172[1], 10);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  const lower = ip.toLowerCase();
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }
  return false;
}

/**
 * Validates that a candidate string is a valid IPv4 or IPv6 address (preventing SSRF/path injection).
 */
function isValidIpAddress(rawIp) {
  const ip = normalizeIpAddress(rawIp);
  return Boolean(ip && net.isIP(ip) !== 0);
}

function getCachedGeo(cacheKey) {
  const entry = geoCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    geoCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function setCachedGeo(cacheKey, data) {
  if (geoCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = geoCache.keys().next().value;
    if (oldestKey) geoCache.delete(oldestKey);
  }
  geoCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS
  });
}

async function isIpGeolocationEnabled() {
  const isDbConnected = mongoose.connection?.readyState === 1;
  const isMocked = Boolean(SystemSettings.findById && SystemSettings.findById.mock);
  if (!isDbConnected && !isMocked) {
    return true;
  }
  try {
    const settings = await readSettings();
    return settings?.integrations?.ipGeolocation?.enabled !== false;
  } catch {
    return true;
  }
}

/**
 * Maps a raw ipwho.is JSON payload into a clean, compact SAPES geolocation structure.
 */
function formatIpWhoisPayload(payload, { originalIp = '', isLocalFallback = false, responseTimeMs = 0, cached = false } = {}) {
  const city = typeof payload?.city === 'string' ? payload.city.trim() : '';
  const region = typeof payload?.region === 'string' ? payload.region.trim() : '';
  const country = typeof payload?.country === 'string' ? payload.country.trim() : '';
  const countryCode = typeof payload?.country_code === 'string' ? payload.country_code.trim().toUpperCase() : '';
  const isp = typeof payload?.connection?.isp === 'string'
    ? payload.connection.isp.trim()
    : (typeof payload?.connection?.org === 'string' ? payload.connection.org.trim() : '');
  const asn = Number.isFinite(Number(payload?.connection?.asn)) ? Number(payload.connection.asn) : null;
  const timezone = typeof payload?.timezone?.id === 'string' ? payload.timezone.id.trim() : '';
  const utcOffset = typeof payload?.timezone?.utc === 'string' ? payload.timezone.utc.trim() : '';
  const flag = typeof payload?.flag?.emoji === 'string' ? payload.flag.emoji : '';
  const latitude = typeof payload?.latitude === 'number' ? Number(payload.latitude.toFixed(4)) : null;
  const longitude = typeof payload?.longitude === 'number' ? Number(payload.longitude.toFixed(4)) : null;

  const locationParts = [city, region, countryCode || country].filter(Boolean);
  const summary = locationParts.join(', ') || country || 'Unknown location';

  // Institutional geo-fence risk assessment for BukSU (Philippines)
  const riskLevel = !countryCode
    ? 'unknown'
    : countryCode === 'PH'
      ? 'normal'
      : 'elevated';
  const riskLabel = riskLevel === 'normal'
    ? 'Domestic (PH)'
    : riskLevel === 'elevated'
      ? `Foreign IP (${countryCode})`
      : 'Unclassified';

  return {
    resolved: true,
    enabled: true,
    ip: originalIp || payload?.ip || '',
    resolvedIp: payload?.ip || originalIp || '',
    isLocalFallback,
    type: payload?.type || '',
    city,
    region,
    country,
    countryCode,
    flag,
    isp,
    asn,
    timezone,
    utcOffset,
    latitude,
    longitude,
    summary,
    riskLevel,
    riskLabel,
    cached,
    failOpen: false,
    responseTimeMs,
    source: 'ipwho.is'
  };
}

/**
 * Looks up geolocation and ISP metadata for an IP address via https://ipwho.is/.
 * - For loopback/private IPs (e.g. localhost development), resolves the server's public egress IP
 *   and flags `isLocalFallback: true` while retaining the original client IP.
 * - Fails open cleanly on timeouts or upstream errors so login/audit flows are never blocked.
 *
 * @param {string} [rawIp='']
 * @param {Object} [options]
 */
async function lookupIpGeolocation(rawIp = '', options = {}) {
  const {
    bypassSettingCheck = false,
    bypassCache = false,
    allowInTest = process.env.IPGEO_ALLOW_IN_TEST === 'true',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch
  } = options;

  if (!bypassSettingCheck) {
    const enabled = await isIpGeolocationEnabled();
    if (!enabled) {
      return {
        resolved: false,
        enabled: false,
        ip: normalizeIpAddress(rawIp),
        summary: '',
        failOpen: false,
        responseTimeMs: 0,
        reason: 'IP Geolocation is disabled in App Settings.'
      };
    }
  }

  const normalizedIp = normalizeIpAddress(rawIp);
  const isLocalFallback = !normalizedIp || isPrivateOrLocalIp(normalizedIp);

  if (!isLocalFallback && !isValidIpAddress(normalizedIp)) {
    return {
      resolved: false,
      enabled: true,
      ip: normalizedIp,
      summary: '',
      failOpen: false,
      responseTimeMs: 0,
      reason: 'Invalid IP address format.'
    };
  }

  const isRunningUnderNodeTest = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (isRunningUnderNodeTest && !allowInTest && fetchImpl === globalThis.fetch) {
    return {
      resolved: false,
      enabled: true,
      ip: normalizedIp,
      summary: '',
      failOpen: true,
      responseTimeMs: 0,
      reason: 'Skipped outbound IP geolocation call in test environment.'
    };
  }

  const cacheKey = isLocalFallback ? LOCAL_PUBLIC_CACHE_KEY : normalizedIp;
  const startTime = Date.now();

  if (!bypassCache) {
    const cachedData = getCachedGeo(cacheKey);
    if (cachedData) {
      return {
        ...cachedData,
        ip: normalizedIp || cachedData.resolvedIp,
        isLocalFallback,
        cached: true,
        responseTimeMs: Date.now() - startTime
      };
    }
  }

  const targetUrl = isLocalFallback
    ? `${IPWHOIS_API_BASE}/`
    : `${IPWHOIS_API_BASE}/${encodeURIComponent(normalizedIp)}`;

  try {
    const response = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });

    const elapsed = Date.now() - startTime;
    if (!response.ok) {
      return {
        resolved: false,
        enabled: true,
        ip: normalizedIp,
        summary: '',
        failOpen: true,
        responseTimeMs: elapsed,
        httpStatus: response.status,
        reason: `ipwho.is responded with HTTP ${response.status}; failing open.`
      };
    }

    const payload = await response.json();
    if (!payload || payload.success === false) {
      return {
        resolved: false,
        enabled: true,
        ip: normalizedIp,
        summary: '',
        failOpen: true,
        responseTimeMs: elapsed,
        reason: payload?.message || 'Unable to resolve geolocation for this IP address.'
      };
    }

    const formatted = formatIpWhoisPayload(payload, {
      originalIp: normalizedIp || payload.ip,
      isLocalFallback,
      responseTimeMs: elapsed,
      cached: false
    });

    setCachedGeo(cacheKey, formatted);
    return formatted;
  } catch (error) {
    return {
      resolved: false,
      enabled: true,
      ip: normalizedIp,
      summary: '',
      failOpen: true,
      responseTimeMs: Date.now() - startTime,
      reason: `Unable to reach ipwho.is API (${error.message}); failing open.`
    };
  }
}

/**
 * Live connectivity probe for Admin Settings -> Test Connection.
 */
async function verifyIpGeolocationConnectivity(options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = 6000 } = options;
  const startTime = Date.now();
  const probeIp = '8.8.8.8';

  try {
    const response = await fetchImpl(`${IPWHOIS_API_BASE}/${probeIp}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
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
        message: `ipwho.is API returned HTTP ${response.status}.`,
        details: {
          provider: 'ipwho.is (IP Geolocation)',
          responseTimeMs: elapsed,
          httpStatus: response.status
        }
      };
    }

    const payload = await response.json();
    if (!payload || payload.success !== true || !payload.country_code) {
      return {
        valid: false,
        status: 'rejected',
        message: payload?.message || 'ipwho.is API returned an unexpected payload.',
        details: {
          provider: 'ipwho.is (IP Geolocation)',
          responseTimeMs: elapsed,
          httpStatus: response.status
        }
      };
    }

    const locationLabel = [payload.city, payload.region, payload.country_code].filter(Boolean).join(', ');
    return {
      valid: true,
      status: 'connected',
      message: `ipwho.is geolocation API verified (probe ${probeIp} → ${locationLabel} in ${elapsed}ms).`,
      details: {
        provider: 'ipwho.is (IP Geolocation)',
        responseTimeMs: elapsed,
        httpStatus: response.status
      }
    };
  } catch (error) {
    return {
      valid: false,
      status: 'network_error',
      message: `Unable to reach ipwho.is API: ${error.message}`,
      details: {
        provider: 'ipwho.is (IP Geolocation)',
        responseTimeMs: Date.now() - startTime
      }
    };
  }
}

module.exports = {
  IPWHOIS_API_BASE,
  normalizeIpAddress,
  isPrivateOrLocalIp,
  isValidIpAddress,
  formatIpWhoisPayload,
  lookupIpGeolocation,
  verifyIpGeolocationConnectivity,
  clearGeoCache
};
