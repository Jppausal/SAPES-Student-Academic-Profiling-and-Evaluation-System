const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const SystemSettings = require('../models/SystemSettings');
const AuditLog = require('../models/AuditLog');
const SessionToken = require('../models/SessionToken');
const SuperAdminUser = require('../models/SuperAdminUser');
const { resetAllTransactionRateLimits } = require('../middleware/transactionRateLimiter');
const { recordAuditLog } = require('../utils/auditLogger');
const {
  normalizeIpAddress,
  isPrivateOrLocalIp,
  isValidIpAddress,
  lookupIpGeolocation,
  verifyIpGeolocationConnectivity,
  clearGeoCache
} = require('../utils/ipGeolocation');

const MOCK_FOREIGN_PAYLOAD = {
  ip: '8.8.8.8',
  success: true,
  type: 'IPv4',
  country: 'United States',
  country_code: 'US',
  region: 'California',
  city: 'San Jose',
  latitude: 37.3394,
  longitude: -121.895,
  flag: { emoji: '🇺🇸' },
  connection: { asn: 15169, org: 'Google LLC', isp: 'Google LLC' },
  timezone: { id: 'America/Los_Angeles', utc: '-08:00' }
};

const MOCK_PH_PAYLOAD = {
  ip: '136.158.249.131',
  success: true,
  type: 'IPv4',
  country: 'Philippines',
  country_code: 'PH',
  region: 'Northern Mindanao (Region X)',
  city: 'Cagayan de Oro',
  latitude: 8.4822,
  longitude: 124.6472,
  flag: { emoji: '🇵🇭' },
  connection: { asn: 17639, org: 'Converge ICT', isp: 'ComClark Network & Technology Corp' },
  timezone: { id: 'Asia/Manila', utc: '+08:00' }
};

test.beforeEach(() => {
  clearGeoCache();
  resetAllTransactionRateLimits();
});

test('normalizeIpAddress, isPrivateOrLocalIp, and isValidIpAddress validate IPs safely', () => {
  assert.equal(normalizeIpAddress('::ffff:8.8.8.8'), '8.8.8.8');
  assert.equal(normalizeIpAddress('1.1.1.1, 10.0.0.1'), '1.1.1.1');
  assert.equal(isPrivateOrLocalIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLocalIp('::1'), true);
  assert.equal(isPrivateOrLocalIp('192.168.1.25'), true);
  assert.equal(isPrivateOrLocalIp('172.20.1.5'), true);
  assert.equal(isPrivateOrLocalIp('8.8.8.8'), false);
  assert.equal(isValidIpAddress('8.8.8.8'), true);
  assert.equal(isValidIpAddress('2001:4860:4860::8888'), true);
  assert.equal(isValidIpAddress('../etc/passwd'), false);
  assert.equal(isValidIpAddress('not-an-ip'), false);
});

test('lookupIpGeolocation resolves foreign IP with elevated risk, caches result, and resolves localhost fallback to PH domestic', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { ipGeolocation: { enabled: true } } })
  }));

  const urls = [];
  const mockFetch = async (url) => {
    urls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => (url.endsWith('/8.8.8.8') ? MOCK_FOREIGN_PAYLOAD : MOCK_PH_PAYLOAD)
    };
  };

  const foreign = await lookupIpGeolocation('8.8.8.8', { fetchImpl: mockFetch });
  assert.equal(foreign.resolved, true);
  assert.equal(foreign.countryCode, 'US');
  assert.equal(foreign.riskLevel, 'elevated');
  assert.equal(foreign.riskLabel, 'Foreign IP (US)');
  assert.equal(foreign.cached, false);
  assert.equal(urls.length, 1);

  // Second call hits cache
  const foreignCached = await lookupIpGeolocation('8.8.8.8', { fetchImpl: mockFetch });
  assert.equal(foreignCached.cached, true);
  assert.equal(urls.length, 1);

  // Localhost resolves public egress IP via https://ipwho.is/ and flags domestic PH
  const local = await lookupIpGeolocation('127.0.0.1', { fetchImpl: mockFetch });
  assert.equal(local.resolved, true);
  assert.equal(local.isLocalFallback, true);
  assert.equal(local.ip, '127.0.0.1');
  assert.equal(local.resolvedIp, '136.158.249.131');
  assert.equal(local.countryCode, 'PH');
  assert.equal(local.riskLevel, 'normal');
  assert.equal(local.riskLabel, 'Domestic (PH)');
  assert.equal(urls[1], 'https://ipwho.is/');
});

test('lookupIpGeolocation skips when disabled in SystemSettings and fails open on upstream error', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { ipGeolocation: { enabled: false } } })
  }));

  let called = false;
  const disabled = await lookupIpGeolocation('8.8.8.8', {
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 200, json: async () => MOCK_FOREIGN_PAYLOAD };
    }
  });
  assert.equal(called, false);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.resolved, false);

  const failed = await lookupIpGeolocation('8.8.8.8', {
    bypassSettingCheck: true,
    fetchImpl: async () => {
      throw new Error('ETIMEDOUT');
    }
  });
  assert.equal(failed.resolved, false);
  assert.equal(failed.failOpen, true);
});

test('verifyIpGeolocationConnectivity validates live ipwho.is probe', async () => {
  const ok = await verifyIpGeolocationConnectivity({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => MOCK_FOREIGN_PAYLOAD })
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.status, 'connected');
  assert.ok(ok.message.includes('San Jose'));

  const fail = await verifyIpGeolocationConnectivity({
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  assert.equal(fail.valid, false);
  assert.equal(fail.status, 'rejected');
});

test('recordAuditLog automatically geo-enriches security events when enabled', async (t) => {
  const prevAllow = process.env.IPGEO_ALLOW_IN_TEST;
  process.env.IPGEO_ALLOW_IN_TEST = 'true';
  t.after(() => {
    if (prevAllow === undefined) delete process.env.IPGEO_ALLOW_IN_TEST;
    else process.env.IPGEO_ALLOW_IN_TEST = prevAllow;
  });

  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { ipGeolocation: { enabled: true } } })
  }));

  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (typeof url === 'string' && url.startsWith('https://ipwho.is/')) {
      return { ok: true, status: 200, json: async () => MOCK_FOREIGN_PAYLOAD };
    }
    return originalFetch(url, init);
  });

  const created = [];
  t.mock.method(AuditLog, 'create', async (doc) => {
    created.push(doc);
    return doc;
  });

  await recordAuditLog({
    userId: '507f1f77bcf86cd799439011',
    userRole: 'faculty',
    userModel: 'FacultyUser',
    action: 'USER_LOGIN',
    targetType: 'session',
    details: { ip: '8.8.8.8', browser: 'Google Chrome', os: 'Windows' }
  });

  assert.equal(created.length, 1);
  assert.equal(created[0].details.geo.city, 'San Jose');
  assert.equal(created[0].details.geo.countryCode, 'US');
  assert.equal(created[0].details.geo.riskLevel, 'elevated');
});

test('Superadmin settings endpoints verify ipGeolocation connectivity and run live IP inspector', async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  const prevAllow = process.env.IPGEO_ALLOW_IN_TEST;
  process.env.JWT_SECRET = 'ipgeo-route-test-secret';
  process.env.IPGEO_ALLOW_IN_TEST = 'true';
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
    if (prevAllow === undefined) delete process.env.IPGEO_ALLOW_IN_TEST;
    else process.env.IPGEO_ALLOW_IN_TEST = prevAllow;
  });

  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { ipGeolocation: { enabled: true } } })
  }));
  t.mock.method(SessionToken, 'findOne', () => ({
    lean: async () => ({ _id: 'session-sa' }),
    then(r) { return Promise.resolve({ _id: 'session-sa' }).then(r); }
  }));
  t.mock.method(SuperAdminUser, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ _id: '507f1f77bcf86cd799439011', role: 'superadmin', accountStatus: 'active' }),
    then(r) { return Promise.resolve({ _id: '507f1f77bcf86cd799439011', role: 'superadmin', accountStatus: 'active' }).then(r); }
  }));

  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (typeof url === 'string' && url.startsWith('https://ipwho.is/')) {
      return {
        ok: true,
        status: 200,
        json: async () => (url.endsWith('/8.8.8.8') ? MOCK_FOREIGN_PAYLOAD : MOCK_PH_PAYLOAD)
      };
    }
    return originalFetch(url, init);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/settings', require('../routes/settingsRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign(
    { tokenType: 'access', userId: '507f1f77bcf86cd799439011', role: 'superadmin', jti: 'jti-sa' },
    process.env.JWT_SECRET
  );

  // 1. Test Connection endpoint
  const verifyRes = await originalFetch(`${base}/api/settings/credential-verifications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ integration: 'ipGeolocation', useActive: true })
  });
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.data.valid, true);
  assert.equal(verifyJson.data.status, 'connected');

  // 2. Live IP Inspector endpoint with valid foreign IP
  const inspectRes = await originalFetch(`${base}/api/settings/ip-geo-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ip: '8.8.8.8' })
  });
  assert.equal(inspectRes.status, 200);
  const inspectJson = await inspectRes.json();
  assert.equal(inspectJson.data.resolved, true);
  assert.equal(inspectJson.data.city, 'San Jose');
  assert.equal(inspectJson.data.riskLevel, 'elevated');

  // 3. Rejects invalid / SSRF-like IP string with 400
  const invalidRes = await originalFetch(`${base}/api/settings/ip-geo-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ip: '../../admin' })
  });
  assert.equal(invalidRes.status, 400);
});
