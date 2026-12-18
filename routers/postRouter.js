const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const { photoUpload } = require('../middleware/upload');
const { matchesActor, validParam } = require('../services/social');
const posts = require('../controllers/postController');

router.use(requireAuth);
router.param('id', validParam);
router.get('/', posts.getAllPosts);
router.get('/user/:id', posts.getPostsByUserId);
router.get('/:id', posts.getPostById);
router.post('/', photoUpload('photo'), matchesActor, posts.createPost);
router.post('/:id/comments', matchesActor, posts.addComment);
router.post('/:id/like', matchesActor, posts.likePost);
router.delete('/:id', matchesActor, posts.deletePost);

module.exports = router;
