const MAX_REGEX_QUERY_LENGTH = 100;
const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Escapes all regex metacharacters and caps input length to prevent ReDoS attacks.
 *
 * @param {unknown} value
 * @param {number} [maxLength=100]
 * @returns {string}
 */
function escapeRegex(value, maxLength = MAX_REGEX_QUERY_LENGTH) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a case-insensitive RegExp safely from untrusted user text.
 *
 * @param {unknown} value
 * @param {string} [flags='i']
 * @returns {RegExp}
 */
function safeRegex(value, flags = 'i') {
  return new RegExp(escapeRegex(value), flags);
}

/**
 * Recursively inspects untrusted input (req.body, req.query, req.params)
 * for NoSQL injection operators ($ne, $gt, $where, $regex, $expr, etc.)
 * and JavaScript prototype pollution keys (__proto__, constructor, prototype).
 *
 * @param {unknown} value
 * @param {string} [path='root']
 * @param {number} [depth=0]
 * @returns {{ safe: boolean, reason?: string, path?: string, key?: string }}
 */
function detectInjectionPayload(value, path = 'root', depth = 0) {
  if (depth > 20) {
    return {
      safe: false,
      reason: 'Payload nesting depth exceeds maximum allowed security threshold.',
      path,
      key: '<depth_limit>'
    };
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const check = detectInjectionPayload(value[index], `${path}[${index}]`, depth + 1);
      if (!check.safe) return check;
    }
    return { safe: true };
  }

  if (value && typeof value === 'object') {
    const ownKeys = Object.getOwnPropertyNames(value);
    for (const key of ownKeys) {
      if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
        return {
          safe: false,
          reason: `Forbidden prototype pollution key "${key}" detected.`,
          path: `${path}.${key}`,
          key
        };
      }

      if (key.startsWith('$') || /\[\s*\$/.test(key)) {
        return {
          safe: false,
          reason: `Forbidden NoSQL query operator "${key}" detected.`,
          path: `${path}.${key}`,
          key
        };
      }

      const childCheck = detectInjectionPayload(value[key], `${path}.${key}`, depth + 1);
      if (!childCheck.safe) return childCheck;
    }
  }

  return { safe: true };
}

/**
 * Sanitizes an object in-place or returns a safe plain clone stripped of $ keys and prototype keys.
 */
function sanitizePlainInput(value, depth = 0) {
  if (depth > 20) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePlainInput(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const key of Object.keys(value)) {
      if (key.startsWith('$') || PROTOTYPE_POLLUTION_KEYS.has(key)) continue;
      clean[key] = sanitizePlainInput(value[key], depth + 1);
    }
    return clean;
  }
  return value;
}

module.exports = {
  MAX_REGEX_QUERY_LENGTH,
  PROTOTYPE_POLLUTION_KEYS,
  escapeRegex,
  safeRegex,
  detectInjectionPayload,
  sanitizePlainInput
};
