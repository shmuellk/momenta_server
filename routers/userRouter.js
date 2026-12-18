const router = require('express').Router();
const users = require('../controllers/userController');
const { loginUser } = require('../controllers/factorController');
const { requireAuth } = require('../middleware/auth');
const { photoUpload } = require('../middleware/upload');
const { limit, sensitive } = require('../middleware/accountLimits');
const { normalizeEmail } = require('../models/accountSecurity');

const perAccount = limit(15, { keyGenerator: req => normalizeEmail(req.body?.email) || 'invalid' });
router.post('/login', limit(20, { skipSuccessfulRequests: true }), perAccount, loginUser);
router.use(requireAuth);
router.get('/', users.getAllUsers);
router.post('/getUser', users.getUser);
router.post('/getUsersComplete', users.getUsersComplete);
router.put('/update', sensitive, users.updateUser);
router.delete('/delete', sensitive, users.deleteUser);
router.post('/updateProfileImage', photoUpload('profileImage'), users.updateProfileImage);

module.exports = router;
