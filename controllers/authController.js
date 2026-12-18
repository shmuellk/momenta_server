const User = require('../models/userModel');
const Pending = require('../models/verificationToken');
const { imageUrl, removePhoto } = require('../middleware/upload');
const { sendCode } = require('../configs/nodemailer');
const {
  COOLDOWN, emailChallenge, proofHash, hashPassword, validPassword, validName,
  normalizeEmail, validUserName, validPhone,
} = require('../models/accountSecurity');

const duplicate = res => res.status(409).json({ code: 'DUPLICATE', error: 'Email or username unavailable.' });
const cooldown = res => res.set('Retry-After', String(COOLDOWN / 1000)).status(429)
  .json({ code: 'COOLDOWN', error: 'Please wait before requesting another code.' });
const expired = res => res.status(410).json({ code: 'CHALLENGE_EXPIRED', error: 'Registration expired.' });
const sent = res => res.json({ ok: true, resendAfter: COOLDOWN / 1000 });

async function deliver(email, challenge, res, newUpload = false) {
  try {
    await sendCode(email, challenge.code);
  } catch {
    const filter = { _id: email, codeHash: challenge.fields.codeHash };
    // Upload middleware discards the photo on a failed registration. A failed
    // resend has no new file, so keep the existing draft for another retry.
    if (newUpload) await Pending.deleteOne(filter);
    else await Pending.updateOne(filter, { $set: { remaining: 0, sentAt: new Date(0) } });
    return res.status(503).json({ code: 'MAIL_UNAVAILABLE', error: 'Unable to send verification email.' });
  }
  return sent(res);
}

async function sendVerificationCode(req, res) {
  const { name, userName, phone, password, gender } = req.body || {};
  const email = normalizeEmail(req.body?.email);
  if (!req.file || !email || !validName(name) || !validUserName(userName) || !validPhone(phone) ||
      !validPassword(password) || !['זכר', 'נקבה'].includes(gender)) {
    return res.status(400).json({ code: 'INVALID_DETAILS', error: 'Invalid registration details.' });
  }
  const existing = await User.exists({ $or: [{ email }, { userName }] }).collation({ locale: 'en', strength: 2 });
  if (existing) return duplicate(res);

  const challenge = emailChallenge(email);
  const profileImage = imageUrl(req);
  const draft = {
    ...challenge.fields, profileImage, name: name.trim(), userName, phone,
    gender, password: await hashPassword(password),
  };
  try {
    // The unique email key and conditional upsert make a concurrent retry fail
    // with a duplicate-key error, without overwriting a freshly issued code.
    const old = await Pending.findOneAndUpdate({
      _id: email, sentAt: { $lte: new Date(Date.now() - COOLDOWN) },
    }, { $set: draft }, { upsert: true, returnDocument: 'before' });
    if (old?.profileImage) await removePhoto(old.profileImage);
  } catch (error) {
    if (error.code === 11000) return cooldown(res);
    throw error;
  }
  return deliver(email, challenge, res, true);
}

async function resendPinCode(req, res) {
  const email = normalizeEmail(req.body?.email);
  if (!email) return expired(res);
  const challenge = emailChallenge(email);
  const pending = await Pending.findOneAndUpdate({
    _id: email, expiresAt: { $gt: new Date() }, sentAt: { $lte: new Date(Date.now() - COOLDOWN) },
  }, { $set: challenge.fields });
  if (!pending) {
    const active = await Pending.exists({ _id: email, expiresAt: { $gt: new Date() } });
    return active ? cooldown(res) : expired(res);
  }
  return deliver(email, challenge, res);
}

async function verifyUser(req, res) {
  const email = normalizeEmail(req.body?.email);
  const { code } = req.body || {};
  if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ code: 'INVALID_CODE', error: 'Expected a six-digit code.' });
  }
  const challenge = { _id: email, expiresAt: { $gt: new Date() }, remaining: { $gt: 0 } };
  const codeHash = proofHash('email', email, code);
  // Atomic consumption prevents concurrent reuse even before Mongo's TTL sweep.
  const draft = await Pending.findOneAndDelete({ ...challenge, codeHash }).select('+password');
  if (!draft) {
    const failed = await Pending.findOneAndUpdate({ ...challenge, codeHash: { $ne: codeHash } }, {
      $inc: { remaining: -1 },
    }, { returnDocument: 'after' });
    if (!failed || !failed.remaining) return expired(res);
    return res.status(400).json({ code: 'INVALID_CODE', error: 'Invalid verification code.' });
  }
  const { name, userName, password, gender, phone, profileImage } = draft;
  try {
    await User.create({ name, userName, password, email, phone, gender, profileImage, verified: true });
  } catch (error) {
    if (error.code === 11000) {
      await removePhoto(profileImage);
      return duplicate(res);
    }
    throw error;
  }
  res.json({ verified: true });
}

module.exports = { sendVerificationCode, resendPinCode, verifyUser };
