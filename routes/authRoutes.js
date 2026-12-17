const express = require('express');
const { register, login, forgotPassword, resetPassword, setupAdmin } = require('../controllers/authController');
const { protect, restrictTo } = require('../middleware/protect');
const { authLimiter, passwordResetLimiter } = require('../middleware/rateLimiter');
const { createInstructor } = require('../controllers/instructorController');

const router = express.Router();

// Public Authentication Routes (with rate limiting)
router.post('/register', authLimiter, register);
router.post('/login', authLimiter, login);
router.post('/forgot-password', passwordResetLimiter, forgotPassword);
router.post('/reset-password', passwordResetLimiter, resetPassword);
router.post('/setup-admin', authLimiter, setupAdmin);

// Admin Protected Route
router.post('/admin/create-instructor', protect, restrictTo('admin'), createInstructor);

module.exports = router;
