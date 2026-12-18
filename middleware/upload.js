const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const multer = require('multer');
const sharp = require('sharp');

const directory = path.resolve(process.env.UPLOAD_DIR || '.local/uploads');
const validFile = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/;
const base = process.env.PUBLIC_BASE_URL;
const mime = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1, fields: 12, parts: 14, fieldSize: 8192 },
});

const imageUrl = req => base + '/uploads/' + req.file.filename;

async function removePhoto(value) {
  if (!value) return;
  const name = path.basename(value);
  if (validFile.test(name) && (value === name || value === base + '/uploads/' + name)) {
    await fs.unlink(path.join(directory, name)).catch(err => {
      if (err.code !== 'ENOENT') console.error('Photo cleanup failed', err.code);
    });
  }
}

// Decode and re-encode the pixels before serving. Discard the original file,
// its name, metadata, and any content appended after the encoded image.
function photoUpload(field) {
  const parse = upload.single(field);
  return (req, res, next) => parse(req, res, async error => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
      .json({ error: 'Invalid multipart form or image size.' });
    if (!req.file) return res.status(400).json({ error: 'Image required.' });
    let pixels;
    try {
      const input = sharp(req.file.buffer, { limitInputPixels: 25000000, failOn: 'error' });
      const { format, pages } = await input.metadata();
      if (!Object.hasOwn(mime, format) || mime[format] !== req.file.mimetype || pages > 1) {
        return res.status(415).json({ error: 'Use JPEG, PNG or WebP.' });
      }
      pixels = await input.rotate().resize({
        width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true,
      }).flatten({ background: '#fff' }).jpeg({ quality: 87 }).toBuffer();
    } catch {
      return res.status(415).json({ error: 'Unsupported image.' });
    }
    const filename = randomUUID() + '.jpg';
    try {
      await fs.writeFile(path.join(directory, filename), pixels, { flag: 'wx', mode: 0o600 });
      req.file = { filename, size: pixels.length, mimetype: 'image/jpeg' };
      res.once('close', () => {
        if (!res.writableFinished || res.statusCode >= 400) void removePhoto(filename);
      });
      next();
    } catch (err) { next(err); }
  });
}

function servePhoto(req, res) {
  const { name } = req.params;
  if (!validFile.test(name)) return res.sendStatus(404);
  return res.sendFile(name, { root: directory, dotfiles: 'deny', maxAge: '1h' });
}

// TTL expiry removes abandoned registration challenges from MongoDB. A grace
// period protects in-flight registrations and uploads during cleanup.
async function collectOrphans() {
  const User = require('../models/userModel');
  const Post = require('../models/postModel');
  const Pending = require('../models/verificationToken');
  for (const name of await fs.readdir(directory)) {
    if (!validFile.test(name)) continue;
    const file = await fs.stat(path.join(directory, name)).catch(() => null);
    if (!file || Date.now() - file.mtimeMs < 24 * 60 * 60 * 1000) continue;
    // Compare suffixes to preserve photos if the configured host changes.
    const suffix = new RegExp('/uploads/' + name.replace('.', '\\.') + '$');
    if (await User.exists({ profileImage: suffix }) || await Pending.exists({ profileImage: suffix }) ||
        await Post.exists({ imageUrl: suffix })) continue;
    await removePhoto(name);
  }
}

module.exports = { directory, photoUpload, imageUrl, removePhoto, servePhoto, collectOrphans };
