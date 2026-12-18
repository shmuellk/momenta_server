// Optional local fixtures. They use the same registration, SMTP, verification,
// login, upload and logout paths as a real client. No direct database writes.
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const people = [
  ['itay', 'Itay Barak', 'itay.barak', 'זכר', 37, 39, 'Heading south.'],
  ['noa', 'Noa Levi', 'noa.levy', 'נקבה', 30, 20, '“Just one more wave,” I said two hours ago.'],
  ['dana', 'Dana Raz', 'dana.raz', 'נקבה', 32],
];

async function photo(id) {
  // The umbrella checks out the app as client/. Standalone clones use Momenta/.
  for (const client of ['client', 'Momenta']) {
    const file = path.resolve(__dirname, '../..', client, 'assets/photos', 'photo' + id + '.jpg');
    try {
      return new Blob([await fs.readFile(file)], { type: 'image/jpeg' });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const data = await sharp({
    create: { width: 512, height: 512, channels: 3, background: id % 2 ? '#f29281' : '#6241e9' },
  }).jpeg().toBuffer();
  return new Blob([data], { type: 'image/jpeg' });
}

async function seed({ url, mail }) {
  if (url !== 'http://127.0.0.1:5001' || process.env.NODE_ENV !== 'development') {
    throw new Error('Fixtures are local only');
  }
  async function submit(route, body, token) {
    const form = body instanceof FormData;
    const response = await fetch(url + route, {
      method: 'POST', redirect: 'error',
      headers: {
        ...(!form && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: form ? body : JSON.stringify(body),
    });
    if (response.status === 409 && route === '/auth/register') return null;
    if (!response.ok) throw new Error('Local fixture ' + route + ' failed with ' + response.status);
    return response.json();
  }
  let created = 0;
  for (const [index, [key, name, userName, gender, avatar, image, text]] of people.entries()) {
    const email = key + '@example.test';
    const password = 'LocalMomenta77';
    const form = new FormData();
    for (const [k, v] of Object.entries({ name, email, password, userName, gender, phone: '050000000' + index })) {
      form.append(k, v);
    }
    form.append('imageProfile', await photo(avatar), 'profile.jpg');
    if (!await submit('/auth/register', form)) continue;
    await submit('/auth/verify', { email, code: mail.codeFor(email) });
    created++;
    if (!image) continue;
    const { token } = await submit('/users/login', { email, password });
    const post = new FormData();
    post.append('photo', await photo(image), 'moment.jpg');
    post.append('text', text);
    await submit('/post', post, token);
    await submit('/auth/logout', {}, token);
  }
  console.log('Sample accounts created:', created, '· Skipped existing emails or usernames:', people.length - created);
}
module.exports = { seed };
