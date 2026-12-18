const mongoose = require('mongoose');
const { Schema } = mongoose;

const message = new Schema({
  sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, trim: true, maxlength: 4000 },
  createdAt: { type: Date, default: Date.now },
});

const chat = new Schema({
  users: {
    type: [{ type: Schema.Types.ObjectId, ref: 'User', required: true }],
    validate: ids => ids.length === 2 && String(ids[0]) !== String(ids[1]),
  },
  // An explicit DM and a hidden match must have distinct identities, even for
  // the same pair of users. Legacy rooms have no key.
  pairKey: { type: String, unique: true, sparse: true },
  messages: [message],
  isAnonymous: { type: Boolean, default: false },
  isRevealed: { type: Boolean, default: false },
  revealRequests: [{
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'accepted', 'declined'], required: true },
  }],
}, { timestamps: true });
chat.index({ users: 1, updatedAt: -1 });

module.exports = mongoose.model('Chat', chat);
