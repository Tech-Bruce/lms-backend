const Enrollment = require('../models/Enrollments');
const Course = require('../models/courseModel');
const User = require('../models/userModel');
const Order = require('../models/Order');
const Razorpay = require('razorpay');
const crypto = require('crypto');

// Helper to obtain a configured Razorpay instance
const getRazorpayInstance = () => {
  const keyId = (process.env.RAZORPAY_KEY_ID || process.env.razorpay_key || '').replace(/,/g, '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || process.env.razorpay_secret || '').replace(/,/g, '').trim();
  if (!keyId || !keySecret) {
    throw new Error('Razorpay credentials are not properly configured.');
  }
  return {
    client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
  };
};

const StudentController = {
  // GET all enrollments for a student (Authenticated)
  getEnrollments: async (req, res) => {
    try {
      const targetUserId = req.params?.userId || req.user?._id;

      // Authorization check: User can only view their own enrollments unless admin or instructor
      if (req.user && req.user._id.toString() !== targetUserId.toString()) {
        if (req.user.role !== 'admin' && req.user.role !== 'instructor') {
          return res.status(403).json({ success: false, message: 'Access denied. You can only view your own enrollments.' });
        }
      }

      const student = await User.findById(targetUserId);
      if (!student) {
        return res.status(404).json({ success: false, message: 'Student account not found' });
      }

      const enrollments = await Enrollment.find({ studentId: targetUserId }).populate('courseId');

      // Data integrity: Gracefully provide fallbacks for orphaned course references without deleting history
      const safeEnrollments = enrollments.map((enr) => {
        const doc = enr.toObject ? enr.toObject() : { ...enr };
        if (!doc.courseId) {
          doc.courseId = {
            _id: null,
            title: 'Archived Course',
            category: 'Archived',
            description: 'This course is currently unavailable or has been archived.',
            price: 0,
            status: 'draft',
            isArchived: true,
          };
        }
        return doc;
      });

      res.status(200).json({ success: true, enrollments: safeEnrollments });
    } catch (error) {
      console.error('Error fetching enrollments:', error);
      res.status(500).json({ success: false, message: 'Internal server error' });
    }
  },

  // Direct Course Enrollment (Admin manual enrollment or Free Course enrollment only)
  enrollInCourse: async (req, res) => {
    try {
      const targetUserId = req.params?.userId || req.user?._id;
      const { courseId } = req.body;

      if (!courseId) {
        return res.status(400).json({ success: false, message: 'Course ID is required' });
      }

      const student = await User.findById(targetUserId);
      if (!student) {
        return res.status(404).json({ success: false, message: 'Student account not found' });
      }

      const course = await Course.findById(courseId);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found' });
      }

      // Check if user is already enrolled
      const alreadyEnrolled = await Enrollment.findOne({ studentId: targetUserId, courseId });
      if (alreadyEnrolled && alreadyEnrolled.paymentStatus === 'paid') {
        return res.status(400).json({ success: false, message: 'You are already enrolled in this course' });
      }

      const isAdmin = req.user && req.user.role === 'admin';
      const isFreeCourse = course.price === 0;

      // Direct enrollment into paid courses without payment verification is forbidden for regular users
      if (!isFreeCourse && !isAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Direct enrollment is not allowed for paid courses. Please complete checkout.',
        });
      }

      let enrollment = alreadyEnrolled;
      if (!enrollment) {
        enrollment = new Enrollment({
          studentId: targetUserId,
          courseId,
          paymentStatus: 'paid',
          paymentMethod: isFreeCourse ? 'free' : 'manual_admin',
          notes: isFreeCourse ? 'Free course enrollment' : `Manual enrollment by admin ${req.user?._id}`,
        });
      } else {
        enrollment.paymentStatus = 'paid';
        enrollment.paymentMethod = isFreeCourse ? 'free' : 'manual_admin';
      }

      await enrollment.save();

      // Update student count on course
      await Course.findByIdAndUpdate(courseId, { $inc: { students: 1 } });

      res.status(201).json({
        success: true,
        message: 'Enrolled successfully',
        enrollment,
      });
    } catch (error) {
      console.error('Error enrolling in course:', error);
      res.status(500).json({ success: false, message: 'Internal server error' });
    }
  },

  // Dedicated Free Course Enrollment Endpoint
  enrollInFreeCourse: async (req, res) => {
    try {
      const userId = req.user._id;
      const { courseId } = req.body;

      if (!courseId) {
        return res.status(400).json({ success: false, message: 'Course ID is required' });
      }

      const course = await Course.findById(courseId);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found' });
      }

      if (course.price > 0) {
        return res.status(403).json({
          success: false,
          message: 'This course requires payment. Please use the paid checkout flow.',
        });
      }

      const alreadyEnrolled = await Enrollment.findOne({ studentId: userId, courseId });
      if (alreadyEnrolled && alreadyEnrolled.paymentStatus === 'paid') {
        return res.status(400).json({ success: false, message: 'You are already enrolled in this course' });
      }

      let enrollment = alreadyEnrolled;
      if (!enrollment) {
        enrollment = new Enrollment({
          studentId: userId,
          courseId,
          paymentStatus: 'paid',
          paymentMethod: 'free',
          notes: 'Enrolled via free course registration',
        });
      } else {
        enrollment.paymentStatus = 'paid';
        enrollment.paymentMethod = 'free';
      }

      await enrollment.save();
      await Course.findByIdAndUpdate(courseId, { $inc: { students: 1 } });

      res.status(201).json({
        success: true,
        message: 'Enrolled in free course successfully',
        enrollment,
      });
    } catch (error) {
      console.error('Free enrollment error:', error);
      res.status(500).json({ success: false, message: 'Failed to enroll in free course' });
    }
  },

  // CREATE Razorpay Payment Order (Authenticated Student)
  createPaymentOrder: async (req, res) => {
    try {
      const { courseId } = req.body;
      const userId = req.user._id;

      if (!courseId) {
        return res.status(400).json({ success: false, message: 'Course ID is required' });
      }

      const course = await Course.findById(courseId);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found' });
      }

      // Check if student is already enrolled with paid status
      const existing = await Enrollment.findOne({ studentId: userId, courseId, paymentStatus: 'paid' });
      if (existing) {
        return res.status(400).json({ success: false, message: 'You are already enrolled in this course' });
      }

      // If course is free (price 0), inform frontend to use free enrollment
      if (course.price === 0) {
        return res.status(200).json({
          success: true,
          isFree: true,
          message: 'This course is free. Please proceed with free enrollment.',
        });
      }

      const { client: razorpayInstance, keyId } = getRazorpayInstance();

      // Payable amount strictly computed from database price (never trust frontend input)
      const amountPaise = Math.round(course.price * 100);
      const receiptId = `rcpt_${courseId.toString().substring(0, 8)}_${Date.now().toString().slice(-6)}`;

      const options = {
        amount: amountPaise,
        currency: 'INR',
        receipt: receiptId,
      };

      const razorpayOrder = await razorpayInstance.orders.create(options);

      // Persist Order in database linked to authenticated user and course
      const order = await Order.create({
        orderId: razorpayOrder.id,
        userId: userId,
        courseId: course._id,
        amount: amountPaise,
        currency: razorpayOrder.currency || 'INR',
        status: 'created',
        receipt: receiptId,
      });

      res.status(200).json({
        success: true,
        isFree: false,
        keyId,
        order: {
          id: order.orderId,
          amount: order.amount,
          currency: order.currency,
        },
      });
    } catch (error) {
      console.error('Error creating payment order:', error);
      res.status(500).json({ success: false, message: 'Payment order creation failed' });
    }
  },

  // VERIFY Razorpay Payment & Enroll Student
  verifyPaymentAndEnroll: async (req, res) => {
    try {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature, courseId } = req.body;
      const userId = req.user ? req.user._id : req.params?.userId;

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !courseId) {
        return res.status(400).json({
          success: false,
          message: 'Missing required payment verification parameters',
        });
      }

      const { keySecret } = getRazorpayInstance();

      // Timing-safe HMAC-SHA256 signature verification
      const body = `${razorpay_order_id}|${razorpay_payment_id}`;
      const expectedSignature = crypto
        .createHmac('sha256', keySecret)
        .update(body)
        .digest('hex');

      const isSignatureValid =
        expectedSignature.length === razorpay_signature.length &&
        crypto.timingSafeEqual(
          Buffer.from(expectedSignature, 'utf-8'),
          Buffer.from(razorpay_signature, 'utf-8')
        );

      if (!isSignatureValid) {
        return res.status(400).json({ success: false, message: 'Invalid payment signature' });
      }

      // Retrieve stored Order from database
      const order = await Order.findOne({ orderId: razorpay_order_id });
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order record not found' });
      }

      // Verify that order belongs to the authenticated user
      if (order.userId.toString() !== userId.toString()) {
        return res.status(403).json({ success: false, message: 'Order ownership verification failed' });
      }

      // Verify that order matches the requested course
      if (order.courseId.toString() !== courseId.toString()) {
        return res.status(400).json({ success: false, message: 'Order course mismatch' });
      }

      // Idempotency: Check if this order was already processed and marked paid with this payment ID
      if (order.status === 'paid' && order.paymentId === razorpay_payment_id) {
        return res.status(200).json({
          success: true,
          message: 'Payment already verified and enrolled successfully',
        });
      }

      // Payment Replay Protection: Ensure payment ID hasn't been used by another order
      const duplicatePayment = await Order.findOne({
        paymentId: razorpay_payment_id,
        _id: { $ne: order._id },
      });
      if (duplicatePayment) {
        return res.status(400).json({
          success: false,
          message: 'Payment ID has already been utilized for another transaction.',
        });
      }

      // Update Order status to paid
      order.status = 'paid';
      order.paymentId = razorpay_payment_id;
      await order.save();

      // Create or update student enrollment with paid status
      let enrollment = await Enrollment.findOne({ studentId: userId, courseId });
      let isNewEnrollment = false;

      if (!enrollment) {
        enrollment = new Enrollment({
          studentId: userId,
          courseId,
          paymentStatus: 'paid',
          paymentMethod: 'razorpay',
          orderId: order._id,
          notes: `Verified payment ${razorpay_payment_id}`,
        });
        isNewEnrollment = true;
      } else {
        enrollment.paymentStatus = 'paid';
        enrollment.paymentMethod = 'razorpay';
        enrollment.orderId = order._id;
        enrollment.notes = `Verified payment ${razorpay_payment_id}`;
      }

      await enrollment.save();

      if (isNewEnrollment) {
        await Course.findByIdAndUpdate(courseId, { $inc: { students: 1 } });
      }

      res.status(200).json({
        success: true,
        message: 'Payment verified and enrolled successfully',
        enrollment,
      });
    } catch (error) {
      console.error('Payment verification error:', error);
      res.status(500).json({ success: false, message: 'Payment verification failed' });
    }
  },

  // RAZORPAY WEBHOOK HANDLER
  handleWebhook: async (req, res) => {
    try {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
      if (!webhookSecret) {
        console.error('Webhook error: RAZORPAY_WEBHOOK_SECRET is not configured.');
        return res.status(500).json({ success: false, message: 'Webhook secret not configured' });
      }

      const signature = req.headers['x-razorpay-signature'];
      if (!signature) {
        return res.status(400).json({ success: false, message: 'Missing webhook signature' });
      }

      // Use raw request body buffer for signature validation
      const rawBody = req.rawBody;
      if (!rawBody) {
        return res.status(400).json({ success: false, message: 'Missing raw request body' });
      }

      const expectedSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');

      const isSignatureValid =
        expectedSignature.length === signature.length &&
        crypto.timingSafeEqual(
          Buffer.from(expectedSignature, 'utf-8'),
          Buffer.from(signature, 'utf-8')
        );

      if (!isSignatureValid) {
        console.warn('Webhook warning: Invalid signature received.');
        return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
      }

      const event = req.body;
      const eventType = event.event;

      // Process payment.captured or order.paid events
      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        const paymentEntity = event.payload?.payment?.entity;
        const razorpayOrderId = paymentEntity?.order_id;
        const razorpayPaymentId = paymentEntity?.id;
        const paymentAmount = paymentEntity?.amount;

        if (razorpayOrderId) {
          const order = await Order.findOne({ orderId: razorpayOrderId });
          if (order) {
            // Confirm amount matches
            if (paymentAmount && order.amount !== paymentAmount) {
              console.error(`Webhook amount mismatch for order ${order.orderId}: expected ${order.amount}, got ${paymentAmount}`);
              return res.status(400).json({ success: false, message: 'Amount mismatch' });
            }

            // Update order status if not yet paid
            if (order.status !== 'paid') {
              order.status = 'paid';
              order.paymentId = razorpayPaymentId;
              await order.save();
            }

            // Ensure enrollment exists and is marked as paid
            let enrollment = await Enrollment.findOne({
              studentId: order.userId,
              courseId: order.courseId,
            });

            if (!enrollment) {
              enrollment = new Enrollment({
                studentId: order.userId,
                courseId: order.courseId,
                paymentStatus: 'paid',
                paymentMethod: 'razorpay',
                orderId: order._id,
                notes: `Enrolled via Webhook: ${razorpayPaymentId}`,
              });
              await enrollment.save();
              await Course.findByIdAndUpdate(order.courseId, { $inc: { students: 1 } });
            } else if (enrollment.paymentStatus !== 'paid') {
              enrollment.paymentStatus = 'paid';
              enrollment.paymentMethod = 'razorpay';
              enrollment.orderId = order._id;
              enrollment.notes = `Updated via Webhook: ${razorpayPaymentId}`;
              await enrollment.save();
            }
          }
        }
      }

      // Return 200 OK to acknowledge receipt of webhook
      res.status(200).json({ status: 'ok' });
    } catch (error) {
      console.error('Webhook processing error:', error);
      res.status(500).json({ success: false, message: 'Webhook processing error' });
    }
  },
};

module.exports = StudentController;
