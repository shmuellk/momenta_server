# Momenta API

**A photo feed and real-time chat with a mutual reveal.** Two people can start talking without sharing profiles. Each receives their own view of the conversation. Names, profile photos and user IDs stay out of the anonymous room until both people agree to share them.

[Full project](https://github.com/shmuellk/momenta-umbrella) · [React Native app](https://github.com/shmuellk/Momenta) · [Example HTTP requests](rest.rest) · [Integration tests](test)

## Quick start

Use Node.js 20.19.5 or a compatible newer LTS and npm. For a server-only checkout, run the following. If you already have the full project, open its `server/` directory and start at `npm ci`.

```sh
git clone https://github.com/shmuellk/momenta_server.git
cd momenta_server
npm ci
npm run local -- --seed
```

The [local launcher](scripts/local.js) starts Express, Socket.IO, MongoDB and an SMTP inbox on your computer. It needs development dependencies and downloads a MongoDB 7.0.24 binary on first use. It supplies its own credentials and ignores any external database and mail settings. No cloud account, Docker, paid service or `.env` file is required.

Wait for the sample account counts, then check the server in another terminal.

```sh
curl -fsS http://127.0.0.1:5001/health
```

| Local service | Address | What to expect |
| --- | --- | --- |
| HTTP and Socket.IO | [127.0.0.1:5001](http://127.0.0.1:5001) | [Health check](http://127.0.0.1:5001/health) returns `{"ready":true}` when MongoDB is connected |
| Verification inbox | [127.0.0.1:8025](http://127.0.0.1:8025/) | The latest six-digit code per address, visible on this computer |
| SMTP | `127.0.0.1:1025` | Captures registration mail locally without forwarding it |
| MongoDB | Dynamic loopback port | Authenticated `mongod` with persistent WiredTiger storage |

### Try the API

Open [rest.rest](rest.rest) in a compatible REST client. Run the requests in order to sign in, load the feed and revoke the session. The file passes the login token to the next requests automatically.

The optional `--seed` flag registers three fictional accounts through the normal registration and email verification flow. It creates two posts on a fresh database. All three accounts use **`LocalMomenta77`** for local testing only.

| Account | Email | Username |
| --- | --- | --- |
| Dana | `dana@example.test` | `dana.raz` |
| Noa | `noa@example.test` | `noa.levy` |
| Itay | `itay@example.test` | `itay.barak` |

The [seed script](scripts/seed.js) looks for photos in `../client/assets/photos` in the full project and `../Momenta/assets/photos` in sibling checkouts. With the server alone it generates color placeholders. To start with the app's photos, check out the client before the first seed. Existing emails and usernames are skipped on subsequent runs.

### Connect the mobile app

Follow the [client prerequisites](https://github.com/shmuellk/Momenta#readme). In a second terminal open `client/` in the full project or `Momenta/` in a separate checkout. Install dependencies and choose one platform.

```sh
npm ci

# Android emulator or USB debugging device
npm run android:local

# Or use iPhone Simulator on macOS
npm run ios:local
```

The client sets `EXPO_PUBLIC_API_URL=http://127.0.0.1:5001`. iPhone Simulator reaches the Mac directly. Android forwards the API and Metro ports with ADB. To reuse an installed Android debug build, stop the previous Metro instance and run `npm run start:local`. A prefilled login form indicates the offline demo. Check `adb reverse --list` for ports 5001 and 8090 if the Android client cannot reach the server.

Sign in as Dana, like a post, leave a comment and reload the feed. Search for `noa` in **Chats**, send a message and reopen the room to see its history. For a mutual reveal, start an anonymous conversation and sign in as the matched account on another client. You can also exercise both sides with [the social integration test](test/social-flow.test.js).

## How the server works

| Area | Implementation |
| --- | --- |
| HTTP | [Express routes](routers) handle accounts, posts and rooms. [Session middleware](middleware/auth.js) identifies the caller from a bearer token. |
| Storage | [Mongoose models](models) store profiles, registration challenges, post metadata, reactions, comments and chat history in MongoDB. Image files live on disk. |
| Real-time chat | [Socket.IO](socketServer.js) checks membership before joining a room or writing a message. [Conversation serializers](services/conversations.js) shape the result for each participant. |
| Photos | [Multer and Sharp](middleware/upload.js) validate and decode JPEG, PNG and WebP files up to 6 MiB and 25 megapixels. The server removes metadata and saves a resized JPEG under a random name. Anyone with a photo URL can read the file. |
| Email | [Nodemailer](configs/nodemailer.js) delivers registration codes over SMTP. The [development inbox](scripts/mailbox.js) keeps test codes in memory. |

### Authentication and recovery

For a new account, use a unique username, a fictional email address, a ten-digit phone number, a photo and a password of at least ten characters and at most 72 UTF-8 bytes. The registration code expires after five minutes, allows five attempts and has a 60-second resend delay. A used code may remain visible in the local inbox. The API rejects reuse.

To try two-factor authentication, create a separate test account. In **Profile**, tap the gear and choose **Two-step verification**. Confirm your password, scan the QR code or enter the key into an authenticator and submit its six digits. Save the eight backup codes when shown. They are displayed once.

At the next login, enter a fresh 30-second authenticator code or choose **Use a backup code**. Each backup code works once. Disabling two-factor authentication requires the password and a fresh code. Changing a password or enabling or disabling the second factor revokes other sessions.

[Account security](models/accountSecurity.js) uses bcrypt for passwords, keyed hashes for verification and recovery codes, and account-bound AES-256-GCM encryption for authenticator secrets. The server stores session token digests. Sessions expire after 24 hours. Request limits apply per server process.

### HTTP and socket contracts

Use `Authorization: Bearer <token>` for protected HTTP requests. Registration, email verification, login and the login challenge run before a session exists.

| Operation | Routes |
| --- | --- |
| Register and verify | `POST /auth/register` with multipart `imageProfile`, `POST /auth/verify`, `POST /auth/resend` |
| Sign in | `POST /users/login` returns a session or a `challengeId`. Submit the challenge and code to `POST /auth/second-factor`. |
| Manage a session | `POST /auth/logout`, `PUT /users/update`, `POST /users/updateProfileImage` |
| Manage two-factor authentication | `POST /auth/otp/setup`, `POST /auth/otp/confirm`, `POST /auth/otp/disable` |
| Read and publish | `GET /post?page=1&limit=5`, `POST /post` with multipart `photo`, `DELETE /post/:id` |
| React and comment | `POST /post/:id/like`, `POST /post/:id/comments` |
| Start or resume a conversation | `POST /chat`, `POST /chat/anonymous`, `GET /chat/:userId` |
| Request or answer a reveal | `POST /chat/anonymous/requestReveal`, `POST /chat/anonymous/respondReveal` |

Connect Socket.IO with `auth: { token }`, emit `joinRoom` with the room ID and wait for a successful acknowledgement. Then emit `sendMessage` with `{ roomId, text }`. The server derives the sender from the session. A `newMessage` event carries a viewer-relative `mine` flag without sender IDs. Clients can refresh history after reconnecting.

## Tests

```sh
npm test
```

The Node.js test runner starts separate temporary databases, mailboxes and HTTP servers on loopback ports 19574 and 19576. It removes its own temporary data after each run. The development server can stay running.

- [Account lifecycle](test/account-flow.test.js) covers verification, expiry, attempt limits, authenticator enrollment, single-use backup codes and session revocation.
- [Social flows](test/social-flow.test.js) cover multipart uploads, post ownership, direct and anonymous room isolation, message delivery and consent across three accounts.
- [Account primitives](test/auth.test.js) and [local inbox](test/mailbox.test.js) cover credential handling, profile serialization and mail capture.

## Local data and configuration

Press Ctrl+C to stop the services. Run `npm run local` to resume without adding sample accounts. The inbox clears on restart. MongoDB data and photos remain under `.local/mongo` and `.local/uploads`. Keep `.local/keys.json` private and with the database. Losing it can prevent database login and authenticator verification.

If startup fails, check the ports above, access to the MongoDB binary host and available disk space. Only one launcher should use a given database directory.

<details>
<summary>Using an independently configured database and SMTP service</summary>

`npm start` loads your own environment. The local launcher and test inbox are separate.

| Setting | Variables |
| --- | --- |
| Database | `MONGO_URI`, `MONGO_DB` |
| Authentication | `AUTH_SECRET` with 32 random bytes encoded as 64 hex characters |
| HTTP and media | `HOST`, `PORT`, `PUBLIC_BASE_URL`, `UPLOAD_DIR` and optional `WEB_ORIGIN` |
| Mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` |

Keep secrets out of Git and public Expo settings. Rotate any previously exposed database and mail credentials. Before external use, configure TLS, provision unique and TTL indexes, and test migration of legacy accounts and media on a backup. Automatic index creation is disabled when `NODE_ENV=production`. Review access to media and shared rate limiting before opening the API to public traffic. Keep the local inbox and sample accounts on loopback.

</details>
