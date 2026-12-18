const fs = require('node:fs/promises');
const http = require('node:http');
const mongoose = require('mongoose');

async function start() {
  const port = Number(process.env.PORT || 5001);
  const host = process.env.HOST || '127.0.0.1';
  if (!/^[a-f0-9]{64}$/i.test(process.env.AUTH_SECRET || '')) {
    throw new Error('Set AUTH_SECRET to a random 32-byte hex key');
  }
  const origin = new URL(process.env.PUBLIC_BASE_URL || 'http://127.0.0.1:' + port);
  if (origin.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(origin.hostname)) {
    throw new Error('Non-local endpoints must use HTTPS');
  }
  process.env.PUBLIC_BASE_URL = origin.origin;
  const app = require('./index');
  const { directory, collectOrphans } = require('./middleware/upload');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await require('./configs/dataBase')();
  const server = http.createServer(app);
  const io = require('./socketServer')(server, app);
  app.set('socketio', io);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const timer = setInterval(() => {
    collectOrphans().catch(() => console.warn('Upload cleanup deferred.'));
  }, 60 * 60 * 1000);
  timer.unref();
  return {
    server, io,
    async close() {
      clearInterval(timer);
      await new Promise(resolve => io.close(resolve));
      await mongoose.disconnect();
    },
  };
}

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  start().then(service => {
    console.log('Momenta API listening on port', service.server.address().port);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.close());
  }).catch(error => {
    console.error('Startup failed. Check MongoDB, port and environment configuration.', error.name);
    process.exit(1);
  });
}

module.exports = { start };
