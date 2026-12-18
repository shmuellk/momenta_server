// Isolated developer runtime. This path intentionally never reads a .env file
// or an existing MongoDB URI. A real mongod uses WiredTiger on the loopback interface.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { MongoMemoryServer } = require('mongodb-memory-server-core');
const { mailbox } = require('./mailbox');

async function localKeys(folder) {
  const filename = path.join(folder, 'keys.json');
  const key = () => randomBytes(32).toString('hex');
  try {
    await fs.writeFile(filename, JSON.stringify({ mongo: key(), secret: key() }), { flag: 'wx', mode: 0o600 });
  } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const keys = JSON.parse(await fs.readFile(filename, 'utf8'));
  if (![keys.mongo, keys.secret].every(k => /^[0-9a-f]{64}$/.test(k))) throw new Error('Invalid local keys');
  return keys;
}

async function launchLocal({ folder, port = 5001, smtpPort = 1025, inboxPort = 8025 }) {
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const keys = await localKeys(folder);
  const dbPath = path.join(folder, 'mongo');
  await fs.mkdir(dbPath, { recursive: true, mode: 0o700 });
  const db = await MongoMemoryServer.create({
    binary: { version: '7.0.24', checkMD5: true },
    auth: { enable: true, customRootName: 'momenta-local', customRootPwd: keys.mongo },
    instance: { dbPath, ip: '127.0.0.1', storageEngine: 'wiredTiger' },
  });
  let mail, app;
  const close = async () => {
    await app?.close();
    await mail?.close();
    await db.stop({ doCleanup: false, force: false });
  };
  try {
    mail = await mailbox(smtpPort, inboxPort);
    Object.assign(process.env, {
      NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port),
      PUBLIC_BASE_URL: 'http://127.0.0.1:' + port, WEB_ORIGIN: '',
      AUTH_SECRET: keys.secret, UPLOAD_DIR: path.join(folder, 'uploads'),
      MONGO_URI: 'mongodb://momenta-local:' + keys.mongo + '@127.0.0.1:' + db.instanceInfo.port + '/?authSource=admin',
      MONGO_DB: 'MomentaDB', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(mail.port),
      SMTP_USER: '', SMTP_PASSWORD: '', MAIL_FROM: 'Momenta <no-reply@momenta.test>',
    });
    app = await require('../server').start();
    return { url: process.env.PUBLIC_BASE_URL, mail, close };
  } catch (error) {
    await require('mongoose').disconnect();
    await close();
    throw error;
  }
}

if (require.main === module) {
  launchLocal({ folder: path.join(__dirname, '..', '.local') }).then(async local => {
    console.log('Momenta API', local.url, '· Local inbox http://127.0.0.1:' + local.mail.inboxPort);
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await local.close();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    if (process.argv.includes('--seed')) {
      try { await require('./seed').seed(local); }
      catch (error) { await stop(); throw error; }
    }
  }).catch(error => {
    console.error('Could not start local services', error.name, error.code || '', error.stack?.split('\n')[1]);
    process.exit(1);
  });
}

module.exports = { launchLocal };
