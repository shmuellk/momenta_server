const crypto = require('node:crypto');
const OTPAuth = require('otpauth');
const bcrypt = require('bcrypt');

const ATTEMPTS = 5;
const TTL = 5 * 60 * 1000;
const COOLDOWN = 60 * 1000;

function key(purpose) {
  const master = process.env.AUTH_SECRET;
  if (!/^[a-f\d]{64}$/i.test(master || '')) {
    throw new Error('AUTH_SECRET must contain 32 random bytes encoded in hex.');
  }
  return crypto.hkdfSync('sha256', Buffer.from(master, 'hex'), 'Momenta', purpose, 32);
}

function proofHash(purpose, account, value) {
  return crypto.createHmac('sha256', key(purpose)).update(String(account)).update('\0').update(value).digest('hex');
}

function emailChallenge(email) {
  const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
  return {
    code,
    fields: {
      codeHash: proofHash('email', email, code), sentAt: new Date(),
      expiresAt: new Date(Date.now() + TTL), remaining: ATTEMPTS,
    },
  };
}

// Authenticator keys must be recoverable for RFC 6238 validation. Bind each
// encrypted value to its owner and keep the encryption key outside MongoDB.
function seal(account, secret) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key('totp'), nonce);
  cipher.setAAD(Buffer.from(String(account)));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function open(account, value) {
  const packed = Buffer.from(value, 'base64');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key('totp'), packed.subarray(0, 12));
  cipher.setAAD(Buffer.from(String(account)));
  cipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([cipher.update(packed.subarray(28)), cipher.final()]).toString('utf8');
}

const totp = (secret, label = 'Momenta') => new OTPAuth.TOTP({
  issuer: 'Momenta', label, algorithm: 'SHA1', digits: 6, period: 30, secret,
});

function provision(user) {
  const instance = totp(new OTPAuth.Secret({ size: 20 }), user.email);
  const secret = instance.secret.base32;
  return { secret, uri: instance.toString(), ciphertext: seal(user._id, secret) };
}

function counter(account, ciphertext, token, timestamp = Date.now()) {
  if (typeof token !== 'string' || !/^\d{6}$/.test(token)) return null;
  const instance = totp(OTPAuth.Secret.fromBase32(open(account, ciphertext)));
  const drift = instance.validate({ token, timestamp, window: 1 });
  return drift === null ? null : Math.floor(timestamp / 30000) + drift;
}

function recoveryHash(account, code) {
  if (typeof code !== 'string' || code.length > 32) return null;
  const normalized = code.toUpperCase().replace(/[\s-]/g, '');
  return /^[0-9A-F]{20}$/.test(normalized) ? proofHash('recovery', account, normalized) : null;
}

function recoveryKit(userId) {
  const codes = Array.from({ length: 8 }, () =>
    crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
  return { codes, hashes: codes.map(code => recoveryHash(userId, code)) };
}

const normalizeEmail = value => {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) ? email : null;
};

function validPassword(value) {
  return typeof value === 'string' && Buffer.byteLength(value) <= 72 &&
    Array.from(value).length >= 10 && !!value.trim();
}

const validName = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80;
const validUserName = value => typeof value === 'string' && /^[\p{L}\p{N}._-]{1,40}$/u.test(value);
const validPhone = value => typeof value === 'string' && /^\d{10}$/.test(value);
const hashPassword = password => bcrypt.hash(password, 12);

module.exports = {
  ATTEMPTS, TTL, COOLDOWN, emailChallenge, proofHash, provision, counter, recoveryHash, recoveryKit,
  validName, validUserName, validPhone, normalizeEmail, validPassword, hashPassword,
};
