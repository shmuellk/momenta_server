const router = require('express').Router();
const registration = require('../controllers/authController');
const { setup, confirm, disable, secondFactor } = require('../controllers/factorController');
const { requireAuth, logout } = require('../middleware/auth');
const { photoUpload } = require('../middleware/upload');
const { limit, sensitive } = require('../middleware/accountLimits');

const emailLimit = limit(12);
router.post('/register', emailLimit, photoUpload('imageProfile'), registration.sendVerificationCode);
router.post('/resend', emailLimit, registration.resendPinCode);
router.post('/verify', limit(20, { skipSuccessfulRequests: true }), registration.verifyUser);
router.post('/second-factor', limit(20, { skipSuccessfulRequests: true }), secondFactor);
router.use(requireAuth);
router.post('/otp/setup', sensitive, setup);
router.post('/otp/confirm', sensitive, confirm);
router.post('/otp/disable', sensitive, disable);
router.post('/logout', logout);

module.exports = router;
