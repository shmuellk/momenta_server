const bcrypt = require('bcrypt');
const User = require('../models/userModel');
const {
  digest, newToken, isToken, sessionFilter, startSession,
} = require('../middleware/auth');
const {
  ATTEMPTS, TTL, normalizeEmail, provision, recoveryKit, recoveryHash, counter,
} = require('../models/accountSecurity');

const invalidPassword = res => res.status(403).json({ code: 'INVALID_PASSWORD', error: 'Incorrect current password.' });
const invalidCode = res => res.status(400).json({ code: 'INVALID_CODE', error: 'Invalid or reused code.' });
const expired = res => res.status(410).json({ code: 'CHALLENGE_EXPIRED', error: 'Challenge expired or exhausted.' });
const unauthorized = res => res.status(401).json({ code: 'INVALID_CREDENTIALS', error: 'Incorrect credentials.' });
const usable = password => typeof password === 'string' && password.length > 0 && password.length <= 1024;
// Same amount of bcrypt work when the email does not belong to a user.
const dummy = bcrypt.hashSync(newToken(), 12);

async function loginUser(req, res) {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!email || !usable(password)) return unauthorized(res);
  const user = await User.findOne({ email, verified: true }).select('+password +twoFactorEnabled');
  const ok = await bcrypt.compare(password, user?.password || dummy);
  if (!user || !ok) return unauthorized(res);
  const current = { _id: user._id, password: user.password };
  if (user.twoFactorEnabled) {
    const challengeId = newToken();
    const result = await User.updateOne({ ...current, twoFactorEnabled: true }, {
      $set: { challenge: {
        digest: digest(challengeId), expiresAt: new Date(Date.now() + TTL), remaining: ATTEMPTS,
      } },
    });
    if (!result.matchedCount) return unauthorized(res);
    return res.set('Cache-Control', 'no-store').json({ requiresTwoFactor: true, challengeId });
  }
  const signedIn = await startSession(res, { ...current, twoFactorEnabled: { $ne: true } });
  if (!signedIn) return unauthorized(res);
}

// A valid proof must match a conditional database write before it can be used.
// Never compare a code, then blindly save a previously loaded user document.
function proof(user, code) {
  const hash = recoveryHash(user._id, code);
  if (hash) return { filter: { recoveryHashes: hash }, change: { $pull: { recoveryHashes: hash } } };
  const step = counter(user._id, user.factorSecret, code);
  if (step === null) return null;
  return {
    filter: { factorSecret: user.factorSecret, lastCounter: { $lt: step } },
    change: { $set: { lastCounter: step } },
  };
}

async function secondFactor(req, res) {
  const { challengeId, code } = req.body || {};
  if (!isToken(challengeId)) return expired(res);
  const filter = {
    'challenge.digest': digest(challengeId), 'challenge.expiresAt': { $gt: new Date() },
    verified: true, twoFactorEnabled: true,
  };
  const user = await User.findOneAndUpdate({ ...filter, 'challenge.remaining': { $gt: 0 } }, {
    $inc: { 'challenge.remaining': -1 },
  }, { returnDocument: 'after' }).select('+factorSecret +challenge');
  if (!user) return expired(res);
  const credential = proof(user, code);
  if (credential) {
    const loggedIn = await startSession(res, {
      ...filter, _id: user._id, ...credential.filter,
    }, { ...credential.change, $unset: { challenge: 1 } });
    if (loggedIn) return;
  }
  return user.challenge.remaining ? invalidCode(res) : expired(res);
}

async function verifyPassword(userId, password) {
  if (!usable(password)) return null;
  const user = await User.findOne({ _id: userId, verified: true })
    .select('+password +factorSecret +twoFactorEnabled +email');
  return user && await bcrypt.compare(password, user.password) ? user : null;
}

async function setup(req, res) {
  const user = await verifyPassword(req.user._id, req.body?.password);
  if (!user) return invalidPassword(res);
  const { secret, uri, ciphertext } = provision(user);
  const result = await User.updateOne({
    _id: user._id, password: user.password, twoFactorEnabled: { $ne: true }, ...sessionFilter(req.token),
  }, {
    $set: { enrollment: {
      secret: ciphertext, session: digest(req.token), remaining: ATTEMPTS, expiresAt: new Date(Date.now() + TTL),
    } },
  });
  if (!result.matchedCount) return res.status(409).json({ error: 'Cannot start enrollment.' });
  res.json({ secret, uri });
}

async function confirm(req, res) {
  const session = digest(req.token);
  const filter = {
    _id: req.user._id, ...sessionFilter(req.token), twoFactorEnabled: { $ne: true },
    'enrollment.session': session, 'enrollment.expiresAt': { $gt: new Date() },
  };
  const user = await User.findOneAndUpdate({ ...filter, 'enrollment.remaining': { $gt: 0 } }, {
    $inc: { 'enrollment.remaining': -1 },
  }, { returnDocument: 'after' }).select('+enrollment');
  if (!user) return expired(res);
  const { secret, remaining } = user.enrollment;
  const step = counter(user._id, secret, req.body?.code);
  if (step === null) return remaining ? invalidCode(res) : expired(res);

  const { codes, hashes } = recoveryKit(user._id);
  const result = await User.updateOne({ ...filter, 'enrollment.secret': secret }, {
    $set: { twoFactorEnabled: true, factorSecret: secret, lastCounter: step, recoveryHashes: hashes },
    $unset: { enrollment: 1, challenge: 1 },
    $pull: { sessions: { digest: { $ne: session } } },
  });
  if (!result.matchedCount) return expired(res);
  res.json({ recoveryCodes: codes });
}

async function disable(req, res) {
  const user = await verifyPassword(req.user._id, req.body?.password);
  if (!user) return invalidPassword(res);
  const credential = user.twoFactorEnabled && proof(user, req.body?.code);
  if (!credential) return invalidCode(res);
  const result = await User.updateOne({
    _id: user._id, twoFactorEnabled: true, password: user.password,
    ...credential.filter, ...sessionFilter(req.token),
  }, {
    $set: { twoFactorEnabled: false },
    $unset: { factorSecret: 1, lastCounter: 1, recoveryHashes: 1, enrollment: 1, challenge: 1 },
    $pull: { sessions: { digest: { $ne: digest(req.token) } } },
  });
  if (!result.matchedCount) return invalidCode(res);
  res.json({ ok: true });
}

module.exports = { loginUser, secondFactor, setup, confirm, disable, verifyPassword, proof, invalidPassword, invalidCode };
