const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const AuditLog = require('../models/AuditLog');
const { createInjectionGuard } = require('../middleware/injectionGuard');
const { securityHeaders } = require('../middleware/securityHeaders');
const { escapeRegex, detectInjectionPayload, MAX_REGEX_QUERY_LENGTH } = require('../utils/inputSecurity');

async function startTestApp(t, { onThreatDetected } = {}) {
  const app = express();
  app.use(securityHeaders);
  app.use(express.json());
  app.use(createInjectionGuard({ onThreatDetected }));
  app.post('/echo', (req, res) => res.json({ success: true, body: req.body, query: req.query }));
  app.get('/search', (req, res) => res.json({ success: true, query: req.query }));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('NoSQL injection guard blocks $ne, $where, and $regex operators across body and query and triggers threat hook', async (t) => {
  const auditEntries = [];
  t.mock.method(AuditLog, 'create', async (doc) => {
    auditEntries.push(doc);
    return doc;
  });

  const threats = [];
  const baseUrl = await startTestApp(t, {
    onThreatDetected: async (info) => {
      threats.push(info);
    }
  });

  // 1. Login bypass attempt via $ne operator
  const nosqlBodyRes = await fetch(`${baseUrl}/echo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: { $ne: null }, password: { $gt: '' } })
  });
  assert.equal(nosqlBodyRes.status, 400);
  const bodyPayload = await nosqlBodyRes.json();
  assert.equal(bodyPayload.success, false);
  assert.equal(bodyPayload.code, 'SECURITY_INJECTION_BLOCKED');

  // 2. Query-string $regex operator injection attempt
  const nosqlQueryRes = await fetch(`${baseUrl}/search?q[$regex]=.*&q[$options]=i`);
  assert.equal(nosqlQueryRes.status, 400);
  const queryPayload = await nosqlQueryRes.json();
  assert.equal(queryPayload.code, 'SECURITY_INJECTION_BLOCKED');

  // 3. Prototype pollution attempt parsed from raw JSON
  const protoRes = await fetch(`${baseUrl}/echo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"__proto__":{"isAdmin":true}}'
  });
  assert.equal(protoRes.status, 400);

  // Security headers present on responses
  assert.equal(nosqlBodyRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(nosqlBodyRes.headers.get('x-frame-options'), 'DENY');
  assert.match(nosqlBodyRes.headers.get('content-security-policy') || '', /default-src 'self'/);

  // Audit logs and threat callback invoked
  assert.equal(threats.length, 3);
  assert.equal(auditEntries.length, 3);
  assert.equal(auditEntries[0].action, 'INJECTION_ATTEMPT_BLOCKED');
  assert.equal(auditEntries[0].userRole, 'system');

  // 4. Legitimate request passes through cleanly
  const cleanRes = await fetch(`${baseUrl}/echo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '2345678901', remarks: 'Student passed 100% of prerequisites.' })
  });
  assert.equal(cleanRes.status, 200);
});

test('inputSecurity escapes regex metacharacters, caps length against ReDoS, and catches constructor pollution', () => {
  const escaped = escapeRegex('IT-(101).*+?[a|b]^$\\');
  assert.equal(escaped, 'IT-\\(101\\)\\.\\*\\+\\?\\[a\\|b\\]\\^\\$\\\\');

  const longInput = 'a'.repeat(300);
  assert.equal(escapeRegex(longInput).length, MAX_REGEX_QUERY_LENGTH);

  const check = detectInjectionPayload({ nested: { constructor: { prototype: {} } } });
  assert.equal(check.safe, false);
  assert.equal(check.key, 'constructor');
});
