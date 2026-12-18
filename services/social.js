const publicFields = 'name userName profileImage';

function validId(value) {
  return typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value);
}

// Older clients also send userId/user1. Never use client-supplied identity
// for authorization, even when it matches the session.
function matchesActor(req, res, next) {
  const actor = String(req.user._id);
  if ([req.body?.userId, req.body?.user1, req.params.userId].some(value =>
    value !== undefined && value !== actor)) {
    return res.status(403).json({ error: 'User does not match the session' });
  }
  next();
}

function validParam(_req, res, next, id) {
  if (!validId(id)) return res.status(400).json({ error: 'Invalid ID' });
  next();
}

module.exports = { publicFields, validId, validParam, matchesActor };
