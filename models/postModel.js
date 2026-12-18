const mongoose = require('mongoose');
const { Schema } = mongoose;

const author = { type: Schema.Types.ObjectId, ref: 'User', required: true };
const commentSchema = new Schema({
  userId: author,
  text: { type: String, required: true, trim: true, maxlength: 2000 },
  createdAt: { type: Date, default: Date.now },
});

const postSchema = new Schema({
  imageUrl: { type: String, required: true },
  text: { type: String, trim: true, maxlength: 4000, default: '' },
  userId: author,
  likes: { type: Number, default: 0 },
  likedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  comments: [commentSchema],
  createdAt: { type: Date, default: Date.now },
});
postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ userId: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('Post', postSchema);
