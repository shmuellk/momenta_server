const Chat = require('../models/chatModel');
const User = require('../models/userModel');
const { publicFields, validId } = require('../services/social');
const { roomFor, consent, announce } = require('../services/conversations');

const missing = res => res.status(404).json({ error: 'Chat not found' });
const isHidden = { isAnonymous: true, isRevealed: { $ne: true } };
const conflict = res => res.status(409).json({ error: 'No pending consent' });

async function createRoom(req, res, partner, anonymous) {
  const me = req.user._id;
  const users = [me, partner];
  const key = (anonymous ? 'anonymous:' : 'direct:') + users.map(String).sort().join(':');
  let chat;
  try {
    chat = await Chat.create({ pairKey: key, users, isAnonymous: anonymous });
    announce(req.app.get('socketio'), chat);
  } catch (error) {
    if (error.code !== 11000) throw error;
    chat = await Chat.findOne({ pairKey: key, users: me });
    if (!chat) return missing(res);
  }
  if (!chat.isAnonymous) await chat.populate('users', publicFields);
  res.json(roomFor(chat, me));
}

async function getOrCreateChat(req, res) {
  const me = req.user._id;
  const target = req.body?.user2;
  if (!validId(target) || me.equals(target)) return res.status(400).json({ error: 'Invalid recipient' });
  const person = await User.findOne({ _id: target, verified: true }).select('_id');
  if (!person) return res.status(404).json({ error: 'Recipient not found' });

  // Never resolve an explicit DM to an anonymous room by matching users.
  const chat = await Chat.findOne({ users: { $all: [me, person._id] }, isAnonymous: false })
    .sort({ isRevealed: 1 }).populate('users', publicFields).lean();
  if (chat) return res.json(roomFor(chat, me));
  await createRoom(req, res, person._id, false);
}

async function getChatsForUser(req, res) {
  const me = req.user._id;
  const { room, summary } = req.query;
  if (room !== undefined && !validId(room)) return res.status(400).json({ error: 'Invalid room ID' });
  const query = Chat.find(room ? { _id: room, users: me } : { users: me }).sort({ updatedAt: -1 });
  if (summary === '1') query.slice('messages', -1);
  const chats = await query.populate('users', publicFields).lean();
  res.json(chats.map(chat => roomFor(chat, me)));
}

async function findMatch(req, res) {
  const me = req.user._id;
  const existing = await Chat.distinct('users', { users: me });
  const [candidate] = await User.aggregate([
    { $match: { verified: true, _id: { $nin: [me, ...existing] } } },
    { $project: { _id: 1 } },
    { $sample: { size: 1 } },
  ]);
  if (!candidate) return res.status(404).json({ error: 'No users available' });
  await createRoom(req, res, candidate._id, true);
}

async function startAnonymousChat(req, res) {
  const me = req.user._id;
  const existing = await Chat.findOne({ users: me, ...isHidden }).sort({ updatedAt: -1 }).lean();
  if (existing) return res.json(roomFor(existing, me));
  await findMatch(req, res);
}

async function startNewAnonymousChat(req, res) {
  const chatId = req.body?.chatId;
  if (!validId(chatId)) return res.status(400).json({ error: 'Invalid room ID' });
  const member = await Chat.exists({ _id: chatId, users: req.user._id });
  if (!member) return missing(res);
  // A new search leaves the existing conversation and its history intact.
  await findMatch(req, res);
}

async function checkRevealStatus(req, res) {
  const me = req.user._id;
  const chat = await Chat.findOne({ _id: req.params.chatId, users: me }).select('revealRequests isRevealed').lean();
  if (!chat) return missing(res);
  res.json(consent(chat, me));
}

async function decide(req, res, requesting) {
  const me = req.user._id;
  const { chatId, accept } = req.body || {};
  if (!validId(chatId) || (!requesting && typeof accept !== 'boolean')) {
    return res.status(400).json({ error: 'Invalid consent decision' });
  }
  const filter = { _id: chatId, users: me, ...isHidden };
  const projection = { users: 1, revealRequests: 1, isRevealed: 1 };
  const options = { returnDocument: 'after', projection, runValidators: true };
  const chat = await Chat.findOne(filter).select(projection).lean();
  if (!chat) return missing(res);
  const partner = chat.users.find(id => !me.equals(id));
  if (!partner) return missing(res);
  let changed;
  if (requesting && !chat.revealRequests?.length) {
    changed = await Chat.findOneAndUpdate({ ...filter, revealRequests: { $size: 0 } },
      { $push: { revealRequests: { userId: me, status: 'accepted' } } }, options);
  }
  if (!changed) {
    // A reciprocal request may have just arrived while we were writing. Only
    // the other participant can consume that request, checked atomically.
    const outstanding = { $size: 1, $elemMatch: { userId: partner, status: 'accepted' } };
    const update = requesting || accept
      ? { $set: { isAnonymous: false, isRevealed: true, revealRequests: [] } }
      : { $push: { revealRequests: { userId: me, status: 'declined' } } };
    changed = await Chat.findOneAndUpdate({
      ...filter, users: { $all: [me, partner] }, revealRequests: outstanding,
    }, update, options);
  }
  if (!changed) return conflict(res);
  announce(req.app.get('socketio'), changed, changed.isRevealed ? 'chatRevealed' : 'consentChanged');
  res.json({ ok: true, ...consent(changed, me) });
}

module.exports = {
  getOrCreateChat, getChatsForUser, startAnonymousChat, startNewAnonymousChat, checkRevealStatus,
  requestReveal: (req, res) => decide(req, res, true),
  respondToReveal: (req, res) => decide(req, res, false),
};
