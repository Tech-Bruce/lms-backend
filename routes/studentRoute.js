const express = require('express');
const router = express.Router();
const StudentController = require('../controllers/StudentContoller');
const { protect, restrictTo } = require('../middleware/protect');

// Student enrollment queries
router.get('/enrollments', protect, StudentController.getEnrollments);
router.get('/enrollments/:userId', protect, StudentController.getEnrollments);

// Direct enrollment (Restricted: Free courses or Admin manual enrollment only)
router.post('/enrollments/:userId', protect, StudentController.enrollInCourse);
router.post('/enroll', protect, StudentController.enrollInCourse);
router.post('/enroll-free', protect, StudentController.enrollInFreeCourse);

// Razorpay Order Creation & Verification (Authenticated Student)
router.post('/payment/create-order', protect, StudentController.createPaymentOrder);
router.post('/payment/verify/:userId', protect, StudentController.verifyPaymentAndEnroll);
router.post('/payment/verify', protect, StudentController.verifyPaymentAndEnroll);

// Razorpay Webhook Listener (Signature validated inside handler via raw body)
router.post('/payment/webhook', StudentController.handleWebhook);

module.exports = router;
