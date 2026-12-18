const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const OTPAuth = require('otpauth');
const User = require('../models/userModel');
const security = require('../models/accountSecurity');
const { digest, newToken, isToken, ownProfile } = require('../middleware/auth');

process.env.AUTH_SECRET = crypto.randomBytes(32).toString('hex');

test('email proof binds six digits to the normalized address with explicit expiry', () => {
  const email = security.normalizeEmail('  DANA@example.com ');
  assert.equal(email, 'dana@example.com');
  assert.equal(security.normalizeEmail('a@example.com,b@example.org'), null);
  assert.equal(security.normalizeEmail({}), null);
  const { code, fields } = security.emailChallenge(email);
  assert.match(code, /^\d{6}$/);
  assert.equal(fields.codeHash, security.proofHash('email', email, code));
  assert.notEqual(fields.codeHash, security.proofHash('email', 'another@example.com', code));
  assert.equal(fields.remaining, 5);
  assert.ok(Math.abs(fields.expiresAt - fields.sentAt - 300_000) < 100);
  assert.ok(!Object.hasOwn(fields, 'code'));
});

test('password length validation respects the bcrypt byte limit and Unicode', () => {
  assert.equal(security.validPassword('123456789'), false);
  assert.equal(security.validPassword('a'.repeat(72)), true);
  assert.equal(security.validPassword('א'.repeat(36)), true);
  assert.equal(security.validPassword('א'.repeat(37)), false);
  assert.equal(security.validPassword({}), false);
});

test('authenticator provisioning binds the encrypted seed to its account', () => {
  const user = { _id: 'sample', email: 'test@example.com' };
  const { secret, uri, ciphertext } = security.provision(user);
  assert.ok(!ciphertext.includes(secret));
  const instance = OTPAuth.URI.parse(uri);
  assert.equal(instance.issuer, 'Momenta');
  assert.equal(instance.label, user.email);
  assert.equal(instance.secret.base32, secret);
  assert.equal(instance.digits, 6);
  assert.equal(instance.period, 30);
  const timestamp = 1_800_000_000_000;
  const code = instance.generate({ timestamp });
  assert.equal(security.counter(user._id, ciphertext, code, timestamp), timestamp / 30000);
  assert.equal(security.counter(user._id, ciphertext, code, timestamp + 30000), timestamp / 30000);
  assert.throws(() => security.counter('a-different-account', ciphertext, code, timestamp));
  assert.equal(security.counter(user._id, ciphertext, '00000', timestamp), null);
});

test('backup codes support manual entry while only account-specific hashes are stored', () => {
  const { codes, hashes } = security.recoveryKit('sample');
  assert.equal(new Set(codes).size, 8);
  assert.equal(new Set(hashes).size, 8);
  codes.forEach((code, i) => {
    assert.match(code, /^[A-F0-9]{4}(?:-[A-F0-9]{4}){4}$/);
    assert.equal(security.recoveryHash('sample', code.replaceAll('-', '').toLowerCase()), hashes[i]);
    assert.notEqual(security.recoveryHash('other', code), hashes[i]);
  });
  assert.equal(security.recoveryHash('sample', '123456'), null);
});

test('serialized profiles exclude credentials, factors, contact information and sessions', () => {
  const token = newToken();
  assert.equal(isToken(token), true);
  assert.equal(isToken(digest(token)), false);
  const user = new User({
    name: 'דנה רז', userName: 'dana', profileImage: '/photo.jpg',
    phone: '0500000000', email: 'dana@example.com', gender: 'נקבה', password: 'hash',
    verified: true, sessions: [{ digest: digest(token), expiresAt: new Date() }],
    twoFactorEnabled: true, factorSecret: 'encrypted', recoveryHashes: ['hash'],
  });
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(user))).sort(), ['_id', 'name', 'profileImage', 'userName']);
  assert.deepEqual(Object.keys(ownProfile(user)).sort(),
    ['_id', 'email', 'gender', 'name', 'phone', 'profileImage', 'twoFactorEnabled', 'userName']);
});
