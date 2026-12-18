const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { mailbox } = require('../scripts/mailbox');

test('development inbox handles a port conflict and accepts only local test messages', async t => {
  const mail = await mailbox(0, 0);
  t.after(() => mail.close());
  await assert.rejects(mailbox(mail.port, 0), { code: 'EADDRINUSE' });
  await assert.rejects(mailbox(0, mail.inboxPort), { code: 'EADDRINUSE' });
  const client = nodemailer.createTransport({ host: '127.0.0.1', port: mail.port, secure: false });
  const recipient = 'tester@example.test';
  const send = text => client.sendMail({ from: 'noreply@example.test', to: recipient, text });
  await send('Verification code 012345');
  await send('New code 678901');
  assert.equal(mail.codeFor(recipient), '678901');
  const url = 'http://127.0.0.1:' + mail.inboxPort;
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /dir="ltr" lang="en"/);
  assert.match(html, /Local verification codes/);
  assert.ok(html.includes(recipient) && html.includes('678901') && !html.includes('012345'));
  assert.equal((await fetch(url + '/other')).status, 404);
  assert.equal((await fetch(url, { method: 'POST' })).status, 404);
});
