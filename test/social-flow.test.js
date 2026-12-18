const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm, readdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const { io } = require('socket.io-client');
const { launchLocal } = require('../scripts/local');

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing socket event ' + event)), 5000);
    timer.unref();
    socket.once(event, payload => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

test('social API over loopback HTTP, SMTP, MongoDB and authenticated sockets', { timeout: 60000 }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'momenta-social-'));
  const sockets = [];
  let runtime;
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await runtime?.close();
    await rm(folder, { recursive: true, force: true });
  });
  runtime = await launchLocal({ folder, port: 19576, smtpPort: 0, inboxPort: 0 });

  async function request(actor, route, body, status = 200, method = body === undefined ? 'GET' : 'POST') {
    const multipart = body instanceof FormData;
    const headers = multipart ? {} : { 'Content-Type': 'application/json' };
    if (actor) headers.Authorization = 'Bearer ' + actor.token;
    const res = await fetch(runtime.url + route, {
      method, headers, body: multipart ? body : JSON.stringify(body), redirect: 'error',
    });
    assert.equal(res.status, status, method + ' ' + route + ' returned ' + res.status);
    const data = await res.json();
    if (actor) {
      assert.equal(res.headers.get('cache-control'), status === 401 ? null : 'no-store');
      const json = JSON.stringify(data);
      assert.ok(!json.includes(actor.token));
      assert.ok(!/"(password|email|phone|gender|sessions|factorSecret|twoFactorEnabled|token|recoveryHashes)":/.test(json));
    }
    return data;
  }

  const jpeg = await sharp({
    create: { width: 24, height: 24, channels: 3, background: '#6554dd' },
  }).jpeg().toBuffer();
  const photo = bytes => new Blob([bytes], { type: 'image/jpeg' });
  async function register(userName) {
    const email = userName + '@example.test';
    const password = randomBytes(24).toString('hex');
    const form = new FormData();
    const details = { email, userName, password, name: 'בדיקה ' + userName, gender: 'זכר', phone: '0500000000' };
    for (const [key, value] of Object.entries(details)) form.append(key, value);
    form.append('imageProfile', photo(jpeg), 'avatar.jpg');
    await request(null, '/auth/register', form);
    const code = runtime.mail.codeFor(email);
    assert.match(code, /^\d{6}$/);
    await request(null, '/auth/verify', { email, code });
    const { user, token } = await request(null, '/users/login', { email, password });
    return { ...user, token };
  }

  const alice = await register('alice');
  const ben = await register('ben');
  const history = (user, query = '') => request(user, '/chat/' + user._id + query);
  await request(null, '/post', undefined, 401);
  await request(null, '/chat/anonymous', {}, 401);
  // Only two accounts exist at the first random match. Register a third as a nonmember.
  const room = await request(alice, '/chat/anonymous', {});
  const chatId = room._id;
  const cara = await register('cara');
  function anonymous(value) {
    const json = JSON.stringify(value);
    assert.ok(!/"(users|sender|senderId|userId|pairKey|revealRequests|name|profileImage|userName)":/.test(json));
    for (const person of [alice, ben, cara]) {
      for (const field of ['_id', 'userName', 'profileImage', 'token', 'email']) {
        assert.ok(!json.includes(person[field]), 'Unexpected identity field ' + field);
      }
    }
  }
  anonymous(room);
  const resumed = await request(ben, '/chat/anonymous', {});
  assert.equal(resumed._id, chatId);
  anonymous(resumed);
  await request(cara, '/chat/' + alice._id, undefined, 403);
  assert.deepEqual(await history(cara, '?room=' + chatId), []);
  await request(cara, '/chat/anonymous/new', { chatId }, 404);
  await request(cara, '/chat/anonymous/checkReveal/' + chatId + '/' + cara._id, undefined, 404);
  await request(cara, '/chat/anonymous/requestReveal', { chatId }, 404);
  await request(cara, '/chat/anonymous/respondReveal', { chatId, accept: true }, 404);
  await request(alice, '/chat/anonymous/respondReveal', { chatId, accept: true }, 409);

  async function connect(actor) {
    const socket = io(runtime.url, {
      auth: actor ? { token: actor.token } : {}, transports: ['websocket'],
      forceNew: true, reconnection: false, autoConnect: false,
    });
    sockets.push(socket);
    const event = nextEvent(socket, actor ? 'connect' : 'connect_error');
    socket.connect();
    await event;
    return socket;
  }
  const ack = (socket, event, body) => socket.timeout(5000).emitWithAck(event, body);
  const joinRoom = (socket, id) => ack(socket, 'joinRoom', id);
  const send = (socket, roomId, text) => ack(socket, 'sendMessage', { roomId, text });
  assert.equal((await connect(null)).connected, false);
  const [a, b, c] = await Promise.all([alice, ben, cara].map(connect));
  const outsiderEvents = [];
  c.onAny(name => outsiderEvents.push(name));
  assert.equal((await joinRoom(c, chatId)).ok, false);
  assert.equal((await send(c, chatId, 'blocked')).ok, false);
  assert.equal((await joinRoom(a, chatId)).ok, true);
  assert.equal((await joinRoom(b, chatId)).ok, true);
  assert.equal((await ack(a, 'sendMessage', { roomId: chatId, text: 'fake', senderId: ben._id })).ok, false);
  const [mine, theirs, saved] = await Promise.all([
    nextEvent(a, 'newMessage'), nextEvent(b, 'newMessage'), send(a, chatId, 'שלום'),
  ]);
  anonymous([mine, theirs, saved]);
  assert.equal(mine.mine, true);
  assert.equal(theirs.mine, false);
  assert.equal(theirs.text, 'שלום');
  assert.equal(theirs._id, saved.messageId);
  assert.equal((await send(a, chatId, 'עוד הודעה')).ok, true);
  const [summary] = await history(ben, '?summary=1');
  anonymous(summary);
  assert.equal(summary.messages.length, 1);
  assert.equal(summary.messages[0].text, 'עוד הודעה');
  assert.equal(summary.messages[0].mine, false);
  const [full] = await history(alice, '?room=' + chatId);
  anonymous(full);
  assert.equal(full.messages.length, 2);

  // A DM to the same person cannot resolve to or identify a hidden room.
  const direct = await request(alice, '/chat', { user2: ben._id });
  assert.notEqual(direct._id, chatId);
  assert.equal(direct.isAnonymous, false);
  assert.equal(direct.messages.length, 0);
  assert.equal((await request(ben, '/chat', { user2: alice._id }))._id, direct._id);
  assert.equal((await joinRoom(a, direct._id)).ok, true);
  assert.equal((await joinRoom(b, direct._id)).ok, true);
  const [dm] = await Promise.all([nextEvent(a, 'newMessage'), send(b, direct._id, 'direct')]);
  assert.equal(dm.roomId, direct._id);
  assert.equal(dm.mine, false);
  assert.deepEqual(outsiderEvents, []);

  const ask = (actor, id) => request(actor, '/chat/anonymous/requestReveal', { chatId: id });
  const respond = (actor, id, accept) => request(actor, '/chat/anonymous/respondReveal', { chatId: id, accept });
  a.emit('chatRevealed', { chatId });
  const [changed, waiting] = await Promise.all([nextEvent(b, 'consentChanged'), ask(alice, chatId)]);
  anonymous([changed, waiting]);
  assert.equal(waiting.pending, true);
  const status = await request(ben, '/chat/anonymous/checkReveal/' + chatId + '/' + ben._id);
  anonymous(status);
  assert.equal(status.shouldPrompt, true);
  await request(alice, '/chat/anonymous/respondReveal', { chatId, accept: true }, 409);
  await request(alice, '/chat/anonymous/requestReveal', { chatId }, 409);
  anonymous(await history(ben, '?room=' + chatId));
  const [agreed, result] = await Promise.all([nextEvent(a, 'chatRevealed'), respond(ben, chatId, true)]);
  assert.deepEqual(agreed, { chatId });
  assert.equal(result.isRevealed, true);
  const [visible] = await history(alice, '?room=' + chatId);
  assert.equal(visible.isRevealed, true);
  assert.equal(visible.users.find(user => user._id === ben._id).profileImage, ben.profileImage);
  assert.equal(visible.messages.length, 2);

  // A different match can be declined permanently without deleting earlier history.
  const [, another] = await Promise.all([
    nextEvent(c, 'inboxChanged'), request(alice, '/chat/anonymous/new', { chatId }),
  ]);
  await ask(alice, another._id);
  assert.equal((await respond(cara, another._id, false)).declined, true);
  const [declined] = await history(alice, '?room=' + another._id);
  anonymous(declined);
  assert.equal(declined.declined, true);
  await request(cara, '/chat/anonymous/requestReveal', { chatId: another._id }, 409);
  await request(alice, '/chat/anonymous/new', { chatId: another._id }, 404);
  assert.equal((await history(alice)).length, 3);
  const last = await request(ben, '/chat/anonymous/new', { chatId });
  const answers = await Promise.all([ask(ben, last._id), ask(cara, last._id)]);
  assert.equal(answers.filter(item => item.isRevealed).length, 1);

  function upload(bytes, userId) {
    const form = new FormData();
    form.append('photo', photo(bytes), 'post.jpg');
    form.append('text', 'תמונה');
    if (userId) form.append('userId', userId);
    return form;
  }
  await request(alice, '/post', upload('invalid JPEG'), 415);
  await request(alice, '/post', upload(jpeg, ben._id), 403);
  const original = Buffer.concat([jpeg, Buffer.from('private-metadata')]);
  const post = await request(alice, '/post', upload(original), 201);
  assert.equal(post.userId, alice._id);
  assert.ok(post.imageUrl.startsWith(runtime.url + '/uploads/'));
  const image = await fetch(post.imageUrl, { redirect: 'error' });
  assert.equal(image.status, 200);
  const pixels = Buffer.from(await image.arrayBuffer());
  assert.equal((await sharp(pixels).metadata()).format, 'jpeg');
  assert.equal(pixels.includes('private-metadata'), false);
  const path = '/post/' + post._id;
  await request(ben, path + '/like', { userId: alice._id }, 403);
  await request(ben, path + '/comments', { userId: alice._id, text: 'spoof' }, 403);
  assert.deepEqual((await request(ben, path + '/like', {})).likedBy, [ben._id]);
  const commented = await request(ben, path + '/comments', { text: '  נהדר  ' });
  assert.equal(commented.comments[0].text, 'נהדר');
  assert.equal(commented.comments[0].userId._id, ben._id);
  const feed = await request(cara, '/post?page=1&limit=5');
  assert.equal(feed.posts[0].userId.userName, alice.userName);
  assert.equal(feed.posts[0].likes, 1);
  assert.deepEqual(feed.posts[0].likedBy, []);
  assert.equal((await request(ben, path + '/like', {})).likes, 0);
  await request(ben, path, undefined, 404, 'DELETE');
  await request(alice, path, undefined, 200, 'DELETE');
  await request(alice, path, undefined, 404);
  assert.ok(!(await readdir(join(folder, 'uploads'))).includes(basename(post.imageUrl)));

  // A logged-out socket must lose delivery even if it never sends another packet.
  await request(ben, '/auth/logout', {});
  await request(ben, '/post', undefined, 401);
  const leaked = [];
  b.on('newMessage', item => leaked.push(item));
  const [reason] = await Promise.all([nextEvent(b, 'disconnect'), send(a, chatId, 'private')]);
  assert.equal(reason, 'io server disconnect');
  assert.deepEqual(leaked, []);
});
