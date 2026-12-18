const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { URI } = require('otpauth');
const sharp = require('sharp');
const { launchLocal } = require('../scripts/local');

test('account lifecycle over loopback HTTP, SMTP and MongoDB', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'momenta-account-'));
  let runtime;
  t.after(async () => {
    await runtime?.close();
    await rm(folder, { recursive: true, force: true });
  });
  runtime = await launchLocal({ folder, port: 19574, smtpPort: 0, inboxPort: 0 });

  async function request(route, body, status = 200, token, method = 'POST') {
    const multipart = body instanceof FormData;
    const headers = multipart ? {} : { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(runtime.url + route, {
      method, headers, body: multipart ? body : JSON.stringify(body), redirect: 'error',
    });
    assert.equal(res.status, status, method + ' ' + route + ' returned ' + res.status);
    return res.json();
  }

  const image = await sharp({
    create: { width: 24, height: 24, channels: 3, background: '#6855eb' },
  }).jpeg().toBuffer();
  const photo = new Blob([image], { type: 'image/jpeg' });
  const password = randomBytes(24).toString('hex');
  async function register(userName) {
    const email = userName + '@example.test';
    const form = new FormData();
    const details = { email, userName, password, name: 'בדיקה', gender: 'נקבה', phone: '0500000000' };
    for (const [key, value] of Object.entries(details)) form.append(key, value);
    form.append('imageProfile', photo, 'avatar.jpg');
    const result = await request('/auth/register', form);
    assert.deepEqual(result, { ok: true, resendAfter: 60 });
    const code = runtime.mail.codeFor(email);
    assert.match(code, /^\d{6}$/);
    return { email, code };
  }

  // Backdate only this disposable draft. The API must reject it even if
  // MongoDB's periodic TTL cleanup hasn't removed it yet.
  const expired = await register('expired');
  const Pending = require('../models/verificationToken');
  const draft = await Pending.findById(expired.email).lean();
  assert.ok(Math.abs(draft.expiresAt - draft.sentAt - 300_000) < 100);
  await Pending.updateOne({ _id: draft._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await request('/auth/verify', expired, 410)).code, 'CHALLENGE_EXPIRED');

  const locked = await register('locked');
  const wrong = { email: locked.email, code: locked.code === '000000' ? '000001' : '000000' };
  for (let i = 0; i < 4; i++) await request('/auth/verify', wrong, 400);
  await request('/auth/verify', wrong, 410);
  await request('/auth/verify', locked, 410);

  const verification = await register('sample');
  const { email } = verification;
  const credentials = { email, password };
  await request('/users/login', credentials, 401);
  await request('/auth/resend', { email }, 429);
  assert.deepEqual(await request('/auth/verify', verification), { verified: true });
  await request('/auth/verify', verification, 410);

  const { user, token } = await request('/users/login', credentials);
  assert.equal(user.email, email);
  assert.equal(user.twoFactorEnabled, false);
  assert.equal(user.password, undefined);
  const account = { userId: user._id };
  const other = await request('/users/login', credentials);
  assert.notEqual(other.token, token);
  await request('/auth/otp/setup', { password: 'invalid' }, 403, token);
  const setup = await request('/auth/otp/setup', { password }, 200, token);
  const authenticator = URI.parse(setup.uri);
  assert.equal(authenticator.secret.base32, setup.secret);
  const now = Date.now();
  const code = authenticator.generate({ timestamp: now });
  const { recoveryCodes } = await request('/auth/otp/confirm', { code }, 200, token);
  assert.equal(new Set(recoveryCodes).size, 8);
  await request('/users/getUser', account, 401, other.token);

  async function challenge() {
    const login = await request('/users/login', credentials);
    assert.equal(login.requiresTwoFactor, true);
    assert.equal(login.token, undefined);
    assert.ok(login.challengeId);
    return login.challengeId;
  }
  const challengeId = await challenge();
  await request('/auth/second-factor', { challengeId, code }, 400);
  // Use the next accepted 30-second step to avoid sleeping or mocking time.
  const nextCode = authenticator.generate({ timestamp: now + 30_000 });
  const proof = { challengeId, code: nextCode };
  const signedIn = await request('/auth/second-factor', proof);
  assert.equal(signedIn.user.twoFactorEnabled, true);
  await request('/auth/second-factor', proof, 410);
  const another = await challenge();
  await request('/auth/second-factor', { challengeId: another, code: nextCode }, 400);
  const backup = await request('/auth/second-factor', { challengeId: another, code: recoveryCodes[0] });
  await request('/auth/second-factor', { challengeId: await challenge(), code: recoveryCodes[0] }, 400);
  await request('/auth/otp/disable', { password, code: recoveryCodes[1] }, 200, backup.token);
  await request('/users/getUser', account, 401, signedIn.token);

  const beforeChange = await request('/users/login', credentials);
  const newPassword = randomBytes(24).toString('hex');
  const update = { currentPassword: password, password: newPassword };
  await request('/users/update', update, 200, backup.token, 'PUT');
  await request('/users/getUser', account, 401, beforeChange.token);
  await request('/users/login', credentials, 401);
  const changed = await request('/users/login', { email, password: newPassword });
  assert.equal(changed.user.twoFactorEnabled, false);
  const avatar = new FormData();
  avatar.append('userId', user._id);
  avatar.append('profileImage', photo, 'new-avatar.jpg');
  const updated = await request('/users/updateProfileImage', avatar, 200, backup.token);
  assert.notEqual(updated.user.profileImage, user.profileImage);
  assert.ok(updated.user.profileImage.startsWith(runtime.url + '/uploads/'));
  await request('/auth/logout', {}, 200, backup.token);
  await request('/users/getUser', account, 401, backup.token);
});
