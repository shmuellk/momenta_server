const { createHash, randomBytes } = require('node:crypto');
const User = require('../models/userModel');

const ACCOUNT_FIELDS = '+email +gender +phone +twoFactorEnabled';
const digest = token => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const isToken = token => typeof token === 'string' && /^[\w-]{43}$/.test(token);

function sessionFilter(token) {
  return { sessions: { $elemMatch: { digest: digest(token), expiresAt: { $gt: new Date() } } } };
}

async function authenticateToken(token) {
  if (!isToken(token)) return null;
  return User.findOne({ verified: true, ...sessionFilter(token) }).select(ACCOUNT_FIELDS);
}

async function requireAuth(req, res, next) {
  const match = /^Bearer ([\w-]{43})$/i.exec(req.get('Authorization') || '');
  const user = match && await authenticateToken(match[1]);
  if (!user) return res.status(401).json({ code: 'UNAUTHORIZED', error: 'Sign in required.' });
  req.user = user;
  req.token = match[1];
  res.set('Cache-Control', 'no-store');
  next();
}

function ownProfile({ _id, name, userName, email, gender, phone, profileImage, twoFactorEnabled }) {
  return { _id, name, userName, email, gender, phone, profileImage, twoFactorEnabled: !!twoFactorEnabled };
}

// The filter includes the factor proof or password version being redeemed.
// A concurrent change to a credential cannot leave behind a valid session.
async function startSession(res, filter, changes = {}) {
  const token = newToken();
  const session = { digest: digest(token), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) };
  const user = await User.findOneAndUpdate({ ...filter, verified: true }, {
    ...changes,
    $push: { sessions: { $each: [session], $slice: -8 } },
  }, { returnDocument: 'after' }).select(ACCOUNT_FIELDS);
  if (!user) return false;
  res.set('Cache-Control', 'no-store').json({ user: ownProfile(user), token });
  return true;
}

async function logout(req, res) {
  await User.updateOne({ _id: req.user._id }, {
    $pull: { sessions: { digest: digest(req.token) } },
  });
  res.json({ ok: true });
}

module.exports = {
  ACCOUNT_FIELDS, requireAuth, authenticateToken, startSession, ownProfile,
  digest, newToken, isToken, sessionFilter, logout,
};
