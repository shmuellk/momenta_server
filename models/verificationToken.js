const mongoose = require('mongoose');

// One pending registration per normalized email. Pending users are never
// visible to search, matching, or login before confirming their mailbox.
const verificationTokenSchema = new mongoose.Schema({
  _id: String,
  name: { type: String, required: true },
  userName: { type: String, required: true },
  phone: { type: String, required: true },
  gender: { type: String, required: true },
  profileImage: { type: String, required: true },
  password: { type: String, required: true, select: false },
  codeHash: { type: String, required: true, select: false },
  remaining: { type: Number, required: true },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model('VerificationToken', verificationTokenSchema);
