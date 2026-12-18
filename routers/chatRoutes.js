const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const { matchesActor, validParam } = require('../services/social');
const chat = require('../controllers/chatController');

router.use(requireAuth);
router.param('userId', validParam);
router.param('chatId', validParam);
router.post('/', matchesActor, chat.getOrCreateChat);
router.get('/:userId', matchesActor, chat.getChatsForUser);
router.post('/anonymous', matchesActor, chat.startAnonymousChat);
router.post('/anonymous/requestReveal', matchesActor, chat.requestReveal);
router.get('/anonymous/checkReveal/:chatId/:userId', matchesActor, chat.checkRevealStatus);
router.post('/anonymous/respondReveal', matchesActor, chat.respondToReveal);
router.post('/anonymous/new', matchesActor, chat.startNewAnonymousChat);

module.exports = router;
