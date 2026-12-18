const http = require('node:http');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { once } = require('node:events');
const loopback = '127.0.0.1';

// Test-only SMTP sink. It has no relay, external network calls or disk storage.
async function mailbox(smtpPort, webPort) {
  const messages = [];
  const latest = email => messages.find(item => item.email === email && item.expires > Date.now());
  const smtp = new SMTPServer({
    authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'], size: 16000,
    logger: false, disableReverseLookup: true,
    onData(stream, session, done) {
      simpleParser(stream).then(({ text }) => {
        const code = text?.match(/\b\d{6}\b/)?.[0];
        const email = session.envelope.rcptTo[0]?.address;
        if (!email || !code || stream.sizeExceeded) return done(new Error('Expected a test code.'));
        messages.unshift({ code, email, expires: Date.now() + 300000 });
        if (messages.length > 20) messages.pop();
        done();
      }).catch(done);
    },
  });
  // smtp-server also forwards TCP errors to its own EventEmitter.
  smtp.on('error', error => console.warn('Local SMTP error', error.code || error.name));
  const listening = once(smtp.server, 'listening');
  smtp.listen(smtpPort, loopback);
  await listening;
  const web = http.createServer((req, res) => {
    const port = web.address().port;
    if (req.method !== 'GET' || req.url !== '/' ||
        ![loopback + ':' + port, 'localhost:' + port].includes(req.headers.host)) {
      return res.writeHead(404).end();
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    const rows = messages.filter(x => latest(x.email) === x).map(x =>
      '<li><span dir="ltr">' + x.email.replace(/[^a-zA-Z0-9@._+-]/g, '•') + '</span><b>' + x.code + '</b></li>');
    res.end(`<!doctype html><html dir="ltr" lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="5"><title>Momenta · Local inbox</title>
<style>body{background:#f6f5fa;color:#181628;font:16px Arial;margin:8vh auto;padding:18px;max-width:560px}
h1,b{color:#6241e9}h1{letter-spacing:-1px}p{line-height:1.7}ul{padding:0}li{display:flex;justify-content:space-between;align-items:center;background:white;border-radius:17px;margin:14px 0;padding:22px;flex-wrap:wrap;gap:16px}b{font-size:26px;letter-spacing:4px}span{overflow-wrap:anywhere}</style>
<h1>Momenta</h1><h2>Local verification codes</h2><p>Test mail stays on this computer. The latest code for each address appears here for five minutes.</p>
<ul>${rows.join('') || '<li>Waiting for a message from Momenta…</li>'}</ul></html>`);
  });
  web.listen(webPort, loopback);
  try { await once(web, 'listening'); }
  catch (err) { smtp.close(); throw err; }
  return {
    port: smtp.server.address().port, inboxPort: web.address().port,
    codeFor: email => latest(email)?.code,
    async close() {
      web.close();
      await new Promise(resolve => smtp.close(resolve));
    },
  };
}

module.exports = { mailbox };
