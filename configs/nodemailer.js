const nodemailer = require('nodemailer');

function createMailer() {
  const host = process.env.SMTP_HOST || '127.0.0.1';
  const port = Number(process.env.SMTP_PORT || 1025);
  const local = ['127.0.0.1', 'localhost', '::1'].includes(host);
  const auth = process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
    : undefined;
  return nodemailer.createTransport({
    host, port, auth, secure: port === 465, requireTLS: !local,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

const transport = createMailer();
async function sendCode(email, code) {
  await transport.sendMail({
    from: process.env.MAIL_FROM || 'Momenta <no-reply@momenta.local>',
    to: { address: email },
    subject: 'Verify your Momenta account',
    text: 'Your Momenta verification code is ' + code + '.\nIt expires in five minutes. Do not share this code with anyone.',
  });
}

module.exports = { sendCode };
