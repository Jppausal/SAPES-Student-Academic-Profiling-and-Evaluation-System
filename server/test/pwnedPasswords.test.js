const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const SystemSettings = require('../models/SystemSettings');
const AuditLog = require('../models/AuditLog');
const SessionToken = require('../models/SessionToken');
const SuperAdminUser = require('../models/SuperAdminUser');
const Student = require('../models/Student');
const { resetAllTransactionRateLimits } = require('../middleware/transactionRateLimiter');
const {
  computeSha1PrefixSuffix,
  parseRangeResponse,
  checkPwnedPassword,
  verifyHibpConnectivity,
  enforcePasswordNotBreached,
  clearPwnedCache
} = require('../utils/pwnedPasswords');

const SAMPLE_PASSWORD = 'password';
const SAMPLE_PREFIX = '5BAA6';
const SAMPLE_SUFFIX = '1E4C9B93F3F0682250B6CF8331B7EE68FD8';
const SAMPLE_HIBP_BODY = [
  '003D68EB55068C33ACE09247EE4C639306B:3',
  '00A5B7A230D6F0D1815F88F36A441A21070:0',
  `${SAMPLE_SUFFIX}:9545824`,
  'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0'
].join('\r\n');

test.beforeEach(() => {
  clearPwnedCache();
  resetAllTransactionRateLimits();
});

test('computeSha1PrefixSuffix splits SHA-1 hash into 5-char prefix and 35-char suffix', () => {
  const result = computeSha1PrefixSuffix(SAMPLE_PASSWORD);
  assert.equal(result.prefix, SAMPLE_PREFIX);
  assert.equal(result.suffix, SAMPLE_SUFFIX);
  assert.equal(result.sha1.length, 40);
});

test('parseRangeResponse matches compromised suffix and ignores zero-count Add-Padding entries', () => {
  const matched = parseRangeResponse(SAMPLE_HIBP_BODY, SAMPLE_SUFFIX);
  assert.equal(matched.pwned, true);
  assert.equal(matched.count, 9545824);
  assert.equal(matched.rangeEntries, 4);

  const paddedDummy = parseRangeResponse(SAMPLE_HIBP_BODY, '00A5B7A230D6F0D1815F88F36A441A21070');
  assert.equal(paddedDummy.pwned, false);
  assert.equal(paddedDummy.count, 0);
});

test('checkPwnedPassword uses k-anonymity (5-char prefix only), Add-Padding header, and caches prefix', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { hibpPwnedPasswords: { enabled: true } } })
  }));

  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      text: async () => SAMPLE_HIBP_BODY
    };
  };

  const first = await checkPwnedPassword(SAMPLE_PASSWORD, { fetchImpl: mockFetch });
  assert.equal(first.checked, true);
  assert.equal(first.pwned, true);
  assert.equal(first.count, 9545824);
  assert.equal(first.prefix, SAMPLE_PREFIX);
  assert.equal(first.cached, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.pwnedpasswords.com/range/${SAMPLE_PREFIX}`);
  assert.equal(calls[0].init.headers['Add-Padding'], 'true');
  assert.equal(new URL(calls[0].url).pathname, `/range/${SAMPLE_PREFIX}`);
  assert.ok(!calls[0].url.includes(SAMPLE_SUFFIX), 'Full hash suffix must never be sent');
  assert.ok(!new URL(calls[0].url).pathname.includes(SAMPLE_PASSWORD), 'Plaintext password must never be sent');

  // Second call for same prefix hits in-memory cache
  const second = await checkPwnedPassword(SAMPLE_PASSWORD, { fetchImpl: mockFetch });
  assert.equal(second.checked, true);
  assert.equal(second.pwned, true);
  assert.equal(second.cached, true);
  assert.equal(calls.length, 1);
});

test('checkPwnedPassword skips lookup when hibpPwnedPasswords is disabled in SystemSettings', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { hibpPwnedPasswords: { enabled: false } } })
  }));

  let fetched = false;
  const result = await checkPwnedPassword(SAMPLE_PASSWORD, {
    fetchImpl: async () => {
      fetched = true;
      return { ok: true, status: 200, text: async () => SAMPLE_HIBP_BODY };
    }
  });

  assert.equal(fetched, false);
  assert.equal(result.enabled, false);
  assert.equal(result.checked, false);
  assert.equal(result.pwned, false);
});

test('checkPwnedPassword fails open on upstream HTTP 503 or network error', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { hibpPwnedPasswords: { enabled: true } } })
  }));

  const httpFail = await checkPwnedPassword(SAMPLE_PASSWORD, {
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' })
  });
  assert.equal(httpFail.checked, false);
  assert.equal(httpFail.pwned, false);
  assert.equal(httpFail.failOpen, true);

  const networkFail = await checkPwnedPassword(SAMPLE_PASSWORD, {
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    }
  });
  assert.equal(networkFail.checked, false);
  assert.equal(networkFail.pwned, false);
  assert.equal(networkFail.failOpen, true);
});

test('verifyHibpConnectivity validates live padded range probe', async () => {
  const ok = await verifyHibpConnectivity({
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => SAMPLE_HIBP_BODY })
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.status, 'connected');
  assert.equal(ok.details.provider, 'Have I Been Pwned (Pwned Passwords)');

  const err = await verifyHibpConnectivity({
    fetchImpl: async () => {
      throw new Error('timeout');
    }
  });
  assert.equal(err.valid, false);
  assert.equal(err.status, 'network_error');
});

test('enforcePasswordNotBreached blocks breached password and logs PASSWORD_BREACH_BLOCKED without plaintext', async (t) => {
  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { hibpPwnedPasswords: { enabled: true } } })
  }));

  const auditEntries = [];
  t.mock.method(AuditLog, 'create', async (entry) => {
    auditEntries.push(entry);
    return entry;
  });

  const guard = await enforcePasswordNotBreached({
    password: SAMPLE_PASSWORD,
    req: { originalUrl: '/api/auth/passwords', headers: {}, ip: '127.0.0.1' },
    actor: { userId: '507f1f77bcf86cd799439011', role: 'student', userModel: 'Student' },
    context: 'in_session_password_change',
    options: {
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => SAMPLE_HIBP_BODY })
    }
  });

  assert.equal(guard.blocked, true);
  assert.equal(guard.status, 400);
  assert.equal(guard.payload.code, 'PASSWORD_BREACHED');
  assert.equal(guard.payload.breachCount, 9545824);
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].action, 'PASSWORD_BREACH_BLOCKED');
  assert.equal(auditEntries[0].details.sha1Prefix, SAMPLE_PREFIX);
  assert.equal(auditEntries[0].details.breachCount, 9545824);

  const serializedAudit = JSON.stringify(auditEntries[0]);
  assert.ok(!serializedAudit.includes(SAMPLE_SUFFIX), 'Audit log must never store full SHA-1 suffix');
  assert.ok(!serializedAudit.includes(`"${SAMPLE_PASSWORD}"`), 'Audit log must never store plaintext password');
});

test('HTTP endpoints enforce HIBP on password change and support live pre-check & admin inspector', async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  const prevAllow = process.env.HIBP_ALLOW_IN_TEST;
  process.env.JWT_SECRET = 'hibp-route-test-secret';
  process.env.HIBP_ALLOW_IN_TEST = 'true';
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
    if (prevAllow === undefined) delete process.env.HIBP_ALLOW_IN_TEST;
    else process.env.HIBP_ALLOW_IN_TEST = prevAllow;
  });

  t.mock.method(SystemSettings, 'findById', () => ({
    lean: async () => ({ integrations: { hibpPwnedPasswords: { enabled: true } } })
  }));
  t.mock.method(SessionToken, 'findOne', () => ({
    lean: async () => ({ _id: 'session-1' }),
    then(r) { return Promise.resolve({ _id: 'session-1' }).then(r); }
  }));

  const currentHash = await bcrypt.hash('UniqueCurPass#2026!', 4);
  t.mock.method(Student, 'findById', () => ({
    select() { return this; },
    then(resolve) {
      resolve({
        _id: '507f1f77bcf86cd799439022',
        role: 'student',
        accountStatus: 'active',
        passwordHash: currentHash,
        save: async () => {}
      });
    }
  }));
  t.mock.method(SuperAdminUser, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ _id: '507f1f77bcf86cd799439011', role: 'superadmin', accountStatus: 'active' }),
    then(resolve) {
      resolve({ _id: '507f1f77bcf86cd799439011', role: 'superadmin', accountStatus: 'active' });
    }
  }));

  const audits = [];
  t.mock.method(AuditLog, 'create', async (doc) => {
    audits.push(doc);
    return doc;
  });

  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (typeof url === 'string' && url.startsWith('https://api.pwnedpasswords.com/range/')) {
      return {
        ok: true,
        status: 200,
        text: async () => SAMPLE_HIBP_BODY
      };
    }
    return originalFetch(url, init);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../routes/authRoutes'));
  app.use('/api/settings', require('../routes/settingsRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const base = `http://127.0.0.1:${server.address().port}`;
  const studentToken = jwt.sign(
    { tokenType: 'access', userId: '507f1f77bcf86cd799439022', role: 'student', jti: 'jti-stu' },
    process.env.JWT_SECRET
  );
  const superAdminToken = jwt.sign(
    { tokenType: 'access', userId: '507f1f77bcf86cd799439011', role: 'superadmin', jti: 'jti-sa' },
    process.env.JWT_SECRET
  );

  // 1. Live breach pre-check endpoint
  const preCheckRes = await originalFetch(`${base}/api/auth/passwords/check-breach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: SAMPLE_PASSWORD })
  });
  assert.equal(preCheckRes.status, 200);
  const preCheckJson = await preCheckRes.json();
  assert.equal(preCheckJson.data.pwned, true);
  assert.equal(preCheckJson.data.count, 9545824);

  // 2. Password change rejects breached password & creates PASSWORD_BREACH_BLOCKED audit entry
  const changeRes = await originalFetch(`${base}/api/auth/passwords`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${studentToken}`
    },
    body: JSON.stringify({
      currentPassword: 'UniqueCurPass#2026!',
      newPassword: SAMPLE_PASSWORD
    })
  });
  assert.equal(changeRes.status, 400);
  const changeJson = await changeRes.json();
  assert.equal(changeJson.code, 'PASSWORD_BREACHED');
  assert.equal(changeJson.breachCount, 9545824);
  assert.ok(audits.some((a) => a.action === 'PASSWORD_BREACH_BLOCKED'));

  // 3. Superadmin Test Connection works for zero-key HIBP integration
  const verifyRes = await originalFetch(`${base}/api/settings/credential-verifications`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${superAdminToken}`
    },
    body: JSON.stringify({ integration: 'hibpPwnedPasswords', useActive: true })
  });
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.data.valid, true);
  assert.equal(verifyJson.data.status, 'connected');

  // 4. Superadmin Live k-Anonymity Breach Inspector endpoint
  const inspectRes = await originalFetch(`${base}/api/settings/hibp-test`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${superAdminToken}`
    },
    body: JSON.stringify({ password: SAMPLE_PASSWORD })
  });
  assert.equal(inspectRes.status, 200);
  const inspectJson = await inspectRes.json();
  assert.equal(inspectJson.data.pwned, true);
  assert.equal(inspectJson.data.prefix, SAMPLE_PREFIX);
  assert.equal(inspectJson.data.rangeEntries, 4);
});
