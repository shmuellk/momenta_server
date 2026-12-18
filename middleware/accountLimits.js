const { rateLimit } = require('express-rate-limit');

function limit(count, options = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000, limit: count,
    standardHeaders: 'draft-7', legacyHeaders: false,
    message: { code: 'RATE_LIMITED', error: 'Please retry later.' },
    ...options,
  });
}

const sensitive = limit(10, {
  keyGenerator: req => String(req.user._id), skipSuccessfulRequests: true,
});

module.exports = { limit, sensitive };
