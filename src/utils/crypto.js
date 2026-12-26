const crypto = require('node:crypto');

const SECRET_SEED = (process.env.CRM_SECRET || '').trim();
if (!SECRET_SEED) {
  throw new Error('Отсутствует обязательная переменная окружения CRM_SECRET');
}
const ENC_KEY = crypto.createHash('sha256').update(SECRET_SEED).digest();

/**
 * Hash a plaintext password with a random 16-byte salt using scrypt.
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

/**
 * Verify a plaintext password against a stored salt:hash string.
 */
function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, originalHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

/**
 * Sign a JSON payload into a compact HMAC-SHA256 token.
 */
function signToken(payload, ttlMs = 1000 * 60 * 60 * 24 * 7) {
  const body = {
    ...payload,
    exp: Date.now() + ttlMs
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', ENC_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verify and decode a signed HMAC-SHA256 token.
 */
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', ENC_KEY).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Encrypt sensitive text (e.g., API tokens) using AES-256-GCM.
 */
function encryptSecret(plaintext) {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypt an AES-256-GCM encrypted secret.
 */
function decryptSecret(ciphertext) {
  if (!ciphertext || !ciphertext.includes(':')) return '';
  try {
    const [ivHex, tagHex, dataHex] = ciphertext.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

/**
 * Mask a secret for safe UI display.
 */
function maskSecret(plaintext) {
  if (!plaintext) return '';
  if (plaintext.length <= 6) return '••••••';
  return `${'•'.repeat(Math.min(12, plaintext.length - 4))}${plaintext.slice(-4)}`;
}

/**
 * Normalize phone numbers (especially KZ +7 / 8 7xx...) to digits for duplicate matching.
 */
function normalizePhone(phone) {
  if (!phone) return '';
  let digits = String(phone).replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = '7' + digits.slice(1);
  } else if (digits.length === 10 && digits.startsWith('7')) {
    digits = '7' + digits;
  }
  return digits;
}

/**
 * Normalize social handles (@username) for matching.
 */
function normalizeHandle(handle) {
  if (!handle) return '';
  return String(handle).trim().replace(/^@+/, '').toLowerCase();
}

/**
 * Verify Meta X-Hub-Signature-256 header when app secret is configured.
 */
function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Parse HTTP Cookie header into key-value map.
 */
function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  encryptSecret,
  decryptSecret,
  maskSecret,
  normalizePhone,
  normalizeHandle,
  verifyMetaSignature,
  parseCookies
};
