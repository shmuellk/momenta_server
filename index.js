const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const mongoose = require('mongoose');
const { servePhoto } = require('./middleware/upload');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
const allowed = process.env.WEB_ORIGIN;
if (allowed) app.use(cors({ origin: allowed, credentials: false }));
app.use(rateLimit({
  windowMs: 60_000, limit: 240, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { code: 'RATE_LIMITED', error: 'Please retry later.' },
}));
app.use(express.json({ limit: '32kb' }));
app.get('/', (_req, res) => res.send('Welcome to the Momenta API.'));
app.get('/health', (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ ready });
});
app.use('/users', require('./routers/userRouter'));
app.use('/auth', require('./routers/authRoutes'));
app.use('/post', require('./routers/postRouter'));
app.use('/chat', require('./routers/chatRoutes'));
app.get('/uploads/:name', servePhoto);
app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === 11000) return res.status(409).json({ error: 'Already in use.' });
  if (error.name === 'ValidationError' || error.name === 'CastError' || error.status === 400) {
    return res.status(400).json({ error: 'Invalid request.' });
  }
  if (error.status === 413) return res.status(413).json({ error: 'Request too large.' });
  // Never log request bodies, session tokens, connection strings or OTPs.
  console.error('Request failed', req.method, req.route?.path, error.name);
  return res.status(500).json({ error: 'Request failed.' });
});
module.exports = app;
