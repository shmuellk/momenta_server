const Post = require('../models/postModel');
const { imageUrl, removePhoto } = require('../middleware/upload');
const { publicFields } = require('../services/social');

const order = { createdAt: -1, _id: -1 };

function authors(query) {
  return query.select('imageUrl text userId likes likedBy createdAt comments._id comments.userId comments.text comments.createdAt')
    .populate('userId', publicFields)
    .populate('comments.userId', publicFields)
    .lean();
}

// A reaction count is public to members. Other people's reaction histories are not.
function reactions(post, viewer) {
  const liked = post.likedBy?.some(id => String(id) === String(viewer)) ?? false;
  return { likes: post.likes ?? 0, liked, likedBy: liked ? [viewer] : [] };
}
function present(post, viewer) {
  const { _id, imageUrl, text, userId, comments, createdAt } = post;
  return { _id, imageUrl, text, userId, comments, createdAt, ...reactions(post, viewer) };
}

async function createPost(req, res) {
  if (!req.file) return res.status(400).json({ error: 'A photo is required' });
  const text = req.body?.text ?? '';
  if (typeof text !== 'string' || text.length > 4000) {
    return res.status(400).json({ error: 'Invalid caption' });
  }
  const post = await Post.create({ imageUrl: imageUrl(req), text, userId: req.user._id });
  res.status(201).json(present(post.toObject(), req.user._id));
}

async function getAllPosts(req, res) {
  const { page = '1', limit = '5' } = req.query;
  const positiveInteger = value => typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value);
  if (!positiveInteger(page) || !positiveInteger(limit) || Number(limit) > 50) {
    return res.status(400).json({ error: 'Invalid pagination' });
  }
  const [posts, totalCount] = await Promise.all([
    authors(Post.find().sort(order).skip((Number(page) - 1) * Number(limit)).limit(Number(limit))),
    Post.countDocuments(),
  ]);
  res.json({ posts: posts.map(post => present(post, req.user._id)), totalCount });
}

async function getPostById(req, res) {
  const post = await authors(Post.findById(req.params.id));
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(present(post, req.user._id));
}

async function getPostsByUserId(req, res) {
  const posts = await authors(Post.find({ userId: req.params.id }).sort(order));
  res.json({ posts: posts.map(post => present(post, req.user._id)) });
}

async function addComment(req, res) {
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 2000) {
    return res.status(400).json({ error: 'Invalid comment' });
  }
  const post = await authors(Post.findByIdAndUpdate(req.params.id,
    { $push: { comments: { userId: req.user._id, text: text.trim() } } },
    { returnDocument: 'after', runValidators: true }));
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(present(post, req.user._id));
}

async function likePost(req, res) {
  // Toggle and recompute in the same document update so concurrent reactions
  // cannot duplicate an ID or drift out of sync with the count.
  const viewer = req.user._id;
  const ids = { $ifNull: ['$likedBy', []] };
  const post = await Post.findByIdAndUpdate(req.params.id, [
    { $set: { likedBy: { $cond: [
      { $in: [viewer, ids] },
      { $setDifference: [ids, [viewer]] },
      { $setUnion: [ids, [viewer]] },
    ] } } },
    { $set: { likes: { $size: '$likedBy' } } },
  ], { returnDocument: 'after', updatePipeline: true }).select('likes likedBy').lean();
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(reactions(post, viewer));
}

async function deletePost(req, res) {
  const post = await Post.findOneAndDelete({ _id: req.params.id, userId: req.user._id }).select('imageUrl');
  if (!post) return res.status(404).json({ error: 'Post not found' });
  await removePhoto(post.imageUrl);
  res.json({ message: 'Post deleted', postId: req.params.id });
}

module.exports = { createPost, getAllPosts, getPostById, getPostsByUserId, addComment, likePost, deletePost };
