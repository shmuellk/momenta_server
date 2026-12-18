const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  digest: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { _id: false });

const challengeSchema = new mongoose.Schema({
  digest: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  remaining: { type: Number, required: true },
}, { _id: false });

const enrollmentSchema = new mongoose.Schema({
  secret: { type: String, required: true },
  session: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  remaining: { type: Number, required: true },
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, select: false },
  phone: { type: String, required: true, select: false },
  userName: { type: String, required: true, trim: true, maxlength: 40 },
  profileImage: String,
  gender: { type: String, required: true, enum: ['זכר', 'נקבה'], select: false },
  password: { type: String, required: true, select: false },
  createdAt: { type: Date, default: Date.now },
  verified: { type: Boolean, default: false },
  sessions: { type: [sessionSchema], select: false },
  challenge: { type: challengeSchema, select: false },
  enrollment: { type: enrollmentSchema, select: false },
  twoFactorEnabled: { type: Boolean, default: false, select: false },
  factorSecret: { type: String, select: false },
  lastCounter: { type: Number, select: false },
  recoveryHashes: { type: [String], select: false },
});

// A populated User, even when accidentally serialized after authentication,
// is limited to the public profile. Only account endpoints return private fields.
userSchema.set('toJSON', {
  transform: (_, { _id, name, userName, profileImage }) => ({ _id, name, userName, profileImage }),
});
userSchema.index({ userName: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
userSchema.index({ 'sessions.digest': 1 }, { sparse: true });
userSchema.index({ 'challenge.digest': 1 }, { sparse: true });

module.exports = mongoose.model('User', userSchema);
