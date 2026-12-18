const { authenticateToken } = require('../middleware/auth');

const roomKey = id => 'chat:' + id;
const accountKey = id => 'member:' + id;

function consent(chat, viewer) {
  const revealed = chat.isRevealed === true;
  const requests = chat.revealRequests || [];
  const declined = !revealed && requests.some(row => row.status === 'declined');
  const request = requests.find(row => row.status === 'accepted');
  const waiting = !revealed && !declined && Boolean(request);
  return {
    isRevealed: revealed, declined,
    pending: waiting && String(request.userId) === String(viewer),
    shouldPrompt: waiting && String(request.userId) !== String(viewer),
  };
}

function messageFor(message, viewer) {
  return {
    _id: message._id,
    text: message.text,
    mine: String(message.sender) === String(viewer),
    createdAt: message.createdAt,
  };
}

// Never serialize the original document. Anonymous responses must not include
// the participants, raw sender IDs, internal pair key or reveal requests.
function roomFor(chat, viewer) {
  const hidden = chat.isAnonymous !== false && chat.isRevealed !== true;
  const room = {
    _id: chat._id,
    isAnonymous: hidden,
    ...consent(chat, viewer),
    messages: (chat.messages || []).map(message => messageFor(message, viewer)),
    updatedAt: chat.updatedAt,
  };
  if (!hidden) {
    room.users = chat.users.map(({ _id, name, userName, profileImage }) =>
      ({ _id, name, userName, profileImage }));
  }
  return room;
}

async function active(socket) {
  const user = await authenticateToken(socket.handshake.auth?.token);
  if (user && String(user._id) === socket.data.userId) return true;
  socket.disconnect(true);
  return false;
}

// Called with a room read after a membership-scoped write. Messages are
// personalized per viewer, and a revoked session cannot keep listening.
async function notify(io, chat, event, message) {
  if (!io) return;
  const chatId = String(chat._id);
  const accounts = chat.users.map(user => accountKey(user._id ?? user));
  const sockets = await io.in(accounts).fetchSockets();
  await Promise.all(sockets.map(async socket => {
    if (!await active(socket)) return;
    if (!event || !socket.rooms.has(roomKey(chatId))) {
      socket.emit('inboxChanged');
    } else if (event === 'newMessage') {
      socket.emit(event, { roomId: chatId, ...messageFor(message, socket.data.userId) });
    } else {
      socket.emit(event, { chatId });
    }
  }));
}

function announce(io, chat, event, message) {
  // The write already committed. Recover from a missed live event by refreshing
  // history on reconnect without suggesting that the client submit it twice.
  notify(io, chat, event, message).catch(() => console.warn('Chat notification unavailable'));
}

module.exports = { roomKey, accountKey, consent, roomFor, active, announce };
