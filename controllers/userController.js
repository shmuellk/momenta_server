const mongoose = require('mongoose');
const User = require('../models/userModel');
const { ACCOUNT_FIELDS, digest, ownProfile, sessionFilter } = require('../middleware/auth');
const { imageUrl, removePhoto } = require('../middleware/upload');
const {
  validName, validUserName, validPhone, normalizeEmail, validPassword, hashPassword,
} = require('../models/accountSecurity');
const { verifyPassword, proof, invalidPassword, invalidCode } = require('./factorController');

const PUBLIC_FIELDS = '_id name userName profileImage';
const forbidden = res => res.status(403).json({ code: 'FORBIDDEN', error: 'That is not your account.' });
const invalid = res => res.status(400).json({ code: 'INVALID_DETAILS', error: 'Invalid account details.' });
const own = req => req.body?.userId === undefined || req.body.userId === String(req.user._id);
const activeAccount = req => ({ _id: req.user._id, ...sessionFilter(req.token) });

async function getAllUsers(req, res) {
  const users = await User.find({ verified: true }).select(PUBLIC_FIELDS).limit(50).lean();
  res.json(users);
}

async function getUsersComplete(req, res) {
  const search = req.body?.searchText;
  if (typeof search !== 'string' || !search.trim() || search.length > 80) return res.json([]);
  const pattern = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const literal = new RegExp(pattern, 'i');
  const users = await User.find({
    verified: true, _id: { $ne: req.user._id }, $or: [{ userName: literal }, { name: literal }],
  }).select(PUBLIC_FIELDS).limit(20).lean();
  res.json(users);
}

async function getUser(req, res) {
  const id = req.body?.userId;
  if (typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id)) return invalid(res);
  if (id === String(req.user._id)) return res.json({ user: ownProfile(req.user) });
  const user = await User.findOne({ _id: id, verified: true }).select(PUBLIC_FIELDS).lean();
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json({ user });
}

async function updateUser(req, res) {
  if (!own(req)) return forbidden(res);
  const { name, userName, email, phone, password, currentPassword } = req.body || {};
  if (email !== undefined && normalizeEmail(email) !== req.user.email) {
    return res.status(403).json({ code: 'VERIFY_EMAIL', error: 'Cannot replace a verified email.' });
  }
  const filter = activeAccount(req);
  const fields = {};
  const changes = { $set: fields };
  if (name !== undefined) {
    if (!validName(name)) return invalid(res);
    fields.name = name.trim();
  }
  if (userName !== undefined) {
    if (!validUserName(userName)) return invalid(res);
    fields.userName = userName;
  }
  if (phone !== undefined) {
    if (!validPhone(phone)) return invalid(res);
    fields.phone = phone;
  }
  if (password !== undefined) {
    if (!validPassword(password)) return invalid(res);
    const user = await verifyPassword(req.user._id, currentPassword);
    if (!user) return invalidPassword(res);
    filter.password = user.password;
    fields.password = await hashPassword(password);
    changes.$pull = { sessions: { digest: { $ne: digest(req.token) } } };
    changes.$unset = { challenge: 1, enrollment: 1 };
  }
  if (!Object.keys(fields).length) return invalid(res);
  try {
    const user = await User.findOneAndUpdate(filter, changes, { returnDocument: 'after' }).select(ACCOUNT_FIELDS);
    if (!user) return forbidden(res);
    res.json({ user: ownProfile(user) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ code: 'DUPLICATE', error: 'Username unavailable.' });
    throw error;
  }
}

async function updateProfileImage(req, res) {
  if (!own(req)) return forbidden(res);
  if (!req.file) return invalid(res);
  const profileImage = imageUrl(req);
  const previous = await User.findOneAndUpdate(activeAccount(req), {
    $set: { profileImage },
  }, { returnDocument: 'before' }).select(ACCOUNT_FIELDS);
  if (!previous) return forbidden(res);
  if (previous.profileImage) await removePhoto(previous.profileImage);
  res.json({ user: { ...ownProfile(previous), profileImage } });
}

async function deleteUser(req, res) {
  if (!own(req) || (req.body?.email !== undefined && normalizeEmail(req.body.email) !== req.user.email)) {
    return forbidden(res);
  }
  const user = await verifyPassword(req.user._id, req.body?.currentPassword);
  if (!user) return invalidPassword(res);
  const filter = { ...activeAccount(req), password: user.password };
  if (user.twoFactorEnabled) {
    const credential = proof(user, req.body?.code);
    if (!credential) return invalidCode(res);
    Object.assign(filter, credential.filter, { twoFactorEnabled: true });
  } else {
    filter.twoFactorEnabled = { $ne: true };
  }
  const removed = await User.findOneAndDelete(filter);
  if (!removed) return forbidden(res);
  if (removed.profileImage) await removePhoto(removed.profileImage);
  res.json({ ok: true });
}

module.exports = { getAllUsers, getUsersComplete, getUser, updateUser, updateProfileImage, deleteUser };
