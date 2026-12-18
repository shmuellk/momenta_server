const { Server } = require('socket.io');
const { Types } = require('mongoose');
const Chat = require('./models/chatModel');
const { authenticateToken } = require('./middleware/auth');
const { validId } = require('./services/social');
const { active, announce, accountKey, roomKey } = require('./services/conversations');

async function joinRoom(socket, id) {
  if (!validId(id)) return { ok: false, error: 'Invalid room ID' };
  const member = await Chat.exists({ _id: id, users: socket.data.userId });
  if (!member) return { ok: false, error: 'Chat not found' };
  await socket.join(roomKey(id));
  return { ok: true };
}

async function sendMessage(io, socket, payload) {
  const { roomId, senderId, text } = payload || {};
  if (!validId(roomId) || !socket.rooms.has(roomKey(roomId))) {
    return { ok: false, error: 'Join the chat before sending' };
  }
  if (senderId !== undefined && senderId !== socket.data.userId) {
    return { ok: false, error: 'Sender does not match the session' };
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) {
    return { ok: false, error: 'Invalid message' };
  }
  const message = {
    _id: new Types.ObjectId(), sender: socket.data.userId, text: text.trim(), createdAt: new Date(),
  };
  const chat = await Chat.findOneAndUpdate(
    { _id: roomId, users: socket.data.userId }, { $push: { messages: message } },
    { returnDocument: 'after', runValidators: true, projection: { users: 1 } },
  );
  if (!chat) return { ok: false, error: 'Chat not found' };
  announce(io, chat, 'newMessage', message);
  return { ok: true, messageId: message._id };
}

function setupSocket(server) {
  const io = new Server(server, { maxHttpBufferSize: 32 * 1024 });
  io.use(async (socket, next) => {
    try {
      const user = await authenticateToken(socket.handshake.auth?.token);
      if (!user) return next(new Error('Sign in required'));
      socket.data.userId = String(user._id);
      next();
    } catch {
      next(new Error('Authentication unavailable'));
    }
  });

  io.on('connection', socket => {
    socket.join(accountKey(socket.data.userId));
    let queue = Promise.resolve();
    let start = Date.now();
    let count = 0;
    function action(name, handle) {
      socket.on(name, (value, acknowledge) => {
        const reply = typeof acknowledge === 'function' ? acknowledge : () => {};
        if (Date.now() - start >= 60000) {
          start = Date.now();
          count = 0;
        }
        if (++count > 120) return reply({ ok: false, error: 'Too many requests' });
        // Process join before send even when both events arrive in one packet.
        queue = queue.then(async () => {
          if (!socket.connected || !await active(socket)) return;
          reply(await handle(value));
        }).catch(() => reply({ ok: false, error: 'Chat unavailable' }));
      });
    }
    action('joinRoom', id => joinRoom(socket, id));
    action('sendMessage', body => sendMessage(io, socket, body));
  });
  return io;
}

module.exports = setupSocket;
