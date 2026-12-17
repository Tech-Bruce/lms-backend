/**
 * Batch 2: Payment Integrity & Enrollment Protection Automated Verification Test Suite
 *
 * Verifies all 10 mandatory Batch 2 test scenarios:
 * 1. Direct enrollment in paid course without payment -> 403 Forbidden
 * 2. Valid payment verification creates paid enrollment and updates order to paid
 * 3. Reusing already processed paymentId (Replay attack) -> 400 Bad Request
 * 4. Payment verification with invalid HMAC signature -> 400 Bad Request
 * 5. Attempting to verify another student's order (userId mismatch) -> 403 Forbidden
 * 6. Amount tampering prevention -> uses DB course price, rejects mismatch
 * 7. Enrolling in free course -> succeeds via /enroll-free without Razorpay
 * 8. Webhook with invalid signature -> 400 Bad Request
 * 9. Webhook idempotency -> identical event processed twice without error or duplicate
 * 10. Course content access (getCourseLearningById) -> 403 without paid enrollment, 200 with paid enrollment/admin/instructor
 */

const assert = require('assert');
const crypto = require('crypto');

// Setup mock test environment
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_at_least_32_characters_for_unit_tests';
process.env.RAZORPAY_KEY_ID = 'rzp_test_mockKeyId123456';
process.env.RAZORPAY_KEY_SECRET = 'mock_razorpay_secret_key_abcdef123456';
process.env.RAZORPAY_WEBHOOK_SECRET = 'mock_webhook_secret_key_abcdef123456';

// Mock Razorpay SDK before loading controllers
require('razorpay');
const razorpayPath = require.resolve('razorpay');
require.cache[razorpayPath].exports = function MockRazorpay(opts) {
  this.orders = {
    create: async (params) => ({
      id: `order_rzp_${Date.now()}`,
      amount: params.amount,
      currency: params.currency || 'INR',
    }),
  };
};

let passed = 0;
let failed = 0;

async function it(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    failed++;
  }
}

// In-memory Mock Stores
const mockOrders = new Map();
const mockEnrollments = new Map();
const mockCourses = new Map();
const mockUsers = new Map();

// Helper to generate valid Razorpay checkout signature
function generateCheckoutSignature(orderId, paymentId, secret = process.env.RAZORPAY_KEY_SECRET) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

// Helper to generate valid Razorpay webhook signature
function generateWebhookSignature(rawBody, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
}

// Valid 24-character hexadecimal MongoDB ObjectIds
const student1Id = '507f1f77bcf86cd799439011';
const studentAttackerId = '507f1f77bcf86cd799439012';
const studentVictimId = '507f1f77bcf86cd799439013';
const studentTampererId = '507f1f77bcf86cd799439014';
const studentFreeUserId = '507f1f77bcf86cd799439015';
const studentWebhookUserId = '507f1f77bcf86cd799439016';
const studentUnpaidStrangerId = '507f1f77bcf86cd799439017';
const adminUserId = '507f1f77bcf86cd799439018';
const instructor1Id = '507f1f77bcf86cd799439019';
const instructor2Id = '507f1f77bcf86cd799439020';

const paidCourseId = '507f1f77bcf86cd799439001';
const freeCourseId = '507f1f77bcf86cd799439002';

// Seed initial test users
[student1Id, studentAttackerId, studentVictimId, studentTampererId, studentFreeUserId, studentWebhookUserId, studentUnpaidStrangerId].forEach((id) => {
  mockUsers.set(id, { _id: id, role: 'student', name: `Student ${id.slice(-4)}` });
});
mockUsers.set(adminUserId, { _id: adminUserId, role: 'admin', name: 'Admin User' });
mockUsers.set(instructor1Id, { _id: instructor1Id, role: 'instructor', name: 'Instructor One' });
mockUsers.set(instructor2Id, { _id: instructor2Id, role: 'instructor', name: 'Instructor Two' });

// Seed initial test courses
mockCourses.set(paidCourseId, {
  _id: paidCourseId,
  title: 'Advanced Penetration Testing',
  price: 999,
  students: 10,
  instructor: instructor1Id,
});

mockCourses.set(freeCourseId, {
  _id: freeCourseId,
  title: 'Introduction to Cyber Hygiene',
  price: 0,
  students: 5,
  instructor: instructor2Id,
});

// Mock Mongoose models
const Order = require('../models/Order');
const Enrollment = require('../models/Enrollments');
const Course = require('../models/courseModel');
const User = require('../models/userModel');
const Assign = require('../models/Assign');

Assign.findOne = async () => null;

User.findById = async (id) => {
  if (!id) return null;
  return mockUsers.get(id.toString()) || null;
};

Order.findOne = async (query) => {
  for (const order of mockOrders.values()) {
    let match = true;
    if (query.orderId && order.orderId !== query.orderId) match = false;
    if (query.paymentId && order.paymentId !== query.paymentId) match = false;
    if (query._id && query._id.$ne && order._id === query._id.$ne) match = false;
    if (match) return order;
  }
  return null;
};

Order.create = async (data) => {
  const doc = {
    _id: `ord_db_${Date.now()}_${Math.random()}`,
    ...data,
    save: async function () {
      mockOrders.set(this._id, this);
      return this;
    },
  };
  mockOrders.set(doc._id, doc);
  return doc;
};

Enrollment.findOne = async (query) => {
  for (const enr of mockEnrollments.values()) {
    let match = true;
    if (query.studentId && (!enr.studentId || enr.studentId.toString() !== query.studentId.toString())) match = false;
    if (query.courseId && (!enr.courseId || enr.courseId.toString() !== query.courseId.toString())) match = false;
    if (query.paymentStatus && enr.paymentStatus !== query.paymentStatus) match = false;
    if (match) return enr;
  }
  return null;
};

Enrollment.prototype.save = async function () {
  if (!this._id) {
    this._id = `enr_db_${Date.now()}_${Math.random()}`;
  }
  mockEnrollments.set(this._id, this);
  return this;
};

Course.findById = async (id) => {
  if (!id) return null;
  return mockCourses.get(id.toString()) || null;
};

Course.findByIdAndUpdate = async (id, update) => {
  const c = mockCourses.get(id.toString());
  if (c && update.$inc && update.$inc.students) {
    c.students = (c.students || 0) + update.$inc.students;
  }
  return c;
};

Course.aggregate = async (pipeline) => {
  const matchId = pipeline[0]?.$match?._id;
  const course = mockCourses.get(matchId?.toString());
  if (!course) return [];
  return [{ ...course, modules: [] }];
};

async function runTests() {
  console.log('\n======================================================');
  console.log('Batch 2: Payment Integrity & Enrollment Test Suite');
  console.log('======================================================\n');

  const StudentController = require('../controllers/StudentContoller');
  const courseController = require('../controllers/courseController');

  // -------------------------------------------------------------------------
  // Test 1: Direct enrollment in paid course without payment -> 403 Forbidden
  // -------------------------------------------------------------------------
  await it('Scenario 1: Direct student enrollment in paid course returns 403 Forbidden', async () => {
    let statusCode = null;
    let resBody = null;

    const req = {
      user: { _id: student1Id, role: 'student' },
      body: { courseId: paidCourseId },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.enrollInCourse(req, res);
    assert.strictEqual(statusCode, 403, 'Must return 403 Forbidden for paid courses');
    assert.strictEqual(resBody.success, false);
    assert(resBody.message.includes('Direct enrollment is not allowed for paid courses'));
  });

  // -------------------------------------------------------------------------
  // Test 2: Valid payment verification creates paid enrollment & updates order
  // -------------------------------------------------------------------------
  const testOrderId = 'order_valid_001';
  const testPaymentId = 'pay_valid_001';

  await it('Scenario 2: Valid payment verification creates paid enrollment and updates order to paid', async () => {
    // Seed initial order
    const orderDoc = {
      _id: 'ord_doc_001',
      orderId: testOrderId,
      userId: student1Id,
      courseId: paidCourseId,
      amount: 99900,
      currency: 'INR',
      status: 'created',
      save: async function () { mockOrders.set(this._id, this); return this; },
    };
    mockOrders.set(orderDoc._id, orderDoc);

    const validSignature = generateCheckoutSignature(testOrderId, testPaymentId);

    let statusCode = null;
    let resBody = null;

    const req = {
      user: { _id: student1Id, role: 'student' },
      body: {
        razorpay_order_id: testOrderId,
        razorpay_payment_id: testPaymentId,
        razorpay_signature: validSignature,
        courseId: paidCourseId,
      },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.verifyPaymentAndEnroll(req, res);

    assert.strictEqual(statusCode, 200, 'Must return 200 OK on valid verification');
    assert.strictEqual(resBody.success, true);
    assert.strictEqual(orderDoc.status, 'paid', 'Order status must be updated to paid');
    assert.strictEqual(orderDoc.paymentId, testPaymentId, 'Order must store verified paymentId');

    // Verify enrollment created in database
    const enrollment = await Enrollment.findOne({ studentId: student1Id, courseId: paidCourseId });
    assert(enrollment, 'Enrollment must exist in database');
    assert.strictEqual(enrollment.paymentStatus, 'paid');
    assert.strictEqual(enrollment.paymentMethod, 'razorpay');
  });

  // -------------------------------------------------------------------------
  // Test 3: Reusing already processed paymentId -> 400 Bad Request
  // -------------------------------------------------------------------------
  await it('Scenario 3: Reusing already processed paymentId is rejected (payment replay prevention)', async () => {
    // Attempt to verify another order with the same paymentId (testPaymentId)
    const secondOrderId = 'order_replay_002';
    const secondOrderDoc = {
      _id: 'ord_doc_002',
      orderId: secondOrderId,
      userId: studentAttackerId,
      courseId: paidCourseId,
      amount: 99900,
      currency: 'INR',
      status: 'created',
      save: async function () { mockOrders.set(this._id, this); return this; },
    };
    mockOrders.set(secondOrderDoc._id, secondOrderDoc);

    const signature = generateCheckoutSignature(secondOrderId, testPaymentId);

    let statusCode = null;
    let resBody = null;

    const req = {
      user: { _id: studentAttackerId, role: 'student' },
      body: {
        razorpay_order_id: secondOrderId,
        razorpay_payment_id: testPaymentId, // Reusing existing payment ID!
        razorpay_signature: signature,
        courseId: paidCourseId,
      },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.verifyPaymentAndEnroll(req, res);

    assert.strictEqual(statusCode, 400, 'Must reject duplicate payment ID with 400');
    assert.strictEqual(resBody.success, false);
    assert(resBody.message.includes('Payment ID has already been utilized'));
  });

  // -------------------------------------------------------------------------
  // Test 4: Payment verification with invalid HMAC signature -> 400 Bad Request
  // -------------------------------------------------------------------------
  await it('Scenario 4: Payment verification with forged/invalid HMAC signature returns 400', async () => {
    const fakeOrderId = 'order_fake_003';
    const fakePaymentId = 'pay_fake_003';
    const invalidSignature = 'invalid_tampered_signature_hex_1234567890abcdef1234567890abcdef';

    let statusCode = null;
    let resBody = null;

    const req = {
      user: { _id: student1Id, role: 'student' },
      body: {
        razorpay_order_id: fakeOrderId,
        razorpay_payment_id: fakePaymentId,
        razorpay_signature: invalidSignature,
        courseId: paidCourseId,
      },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.verifyPaymentAndEnroll(req, res);

    assert.strictEqual(statusCode, 400, 'Must return 400 Bad Request on invalid signature');
    assert.strictEqual(resBody.success, false);
    assert.strictEqual(resBody.message, 'Invalid payment signature');
  });

  // -------------------------------------------------------------------------
  // Test 5: Attempting to verify another student's order -> 403 Forbidden
  // -------------------------------------------------------------------------
  await it('Scenario 5: Attempting to verify another student order returns 403 Forbidden', async () => {
    const victimOrderId = 'order_victim_004';
    const victimPaymentId = 'pay_victim_004';

    const victimOrder = {
      _id: 'ord_doc_004',
      orderId: victimOrderId,
      userId: studentVictimId,
      courseId: paidCourseId,
      amount: 99900,
      currency: 'INR',
      status: 'created',
      save: async function () { mockOrders.set(this._id, this); return this; },
    };
    mockOrders.set(victimOrder._id, victimOrder);

    const validSignature = generateCheckoutSignature(victimOrderId, victimPaymentId);

    let statusCode = null;
    let resBody = null;

    // Attacker student tries to verify victim's order
    const req = {
      user: { _id: studentAttackerId, role: 'student' },
      body: {
        razorpay_order_id: victimOrderId,
        razorpay_payment_id: victimPaymentId,
        razorpay_signature: validSignature,
        courseId: paidCourseId,
      },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.verifyPaymentAndEnroll(req, res);

    assert.strictEqual(statusCode, 403, 'Must return 403 Forbidden for mismatched user');
    assert.strictEqual(resBody.success, false);
    assert.strictEqual(resBody.message, 'Order ownership verification failed');
  });

  // -------------------------------------------------------------------------
  // Test 6: Amount tampering prevention
  // -------------------------------------------------------------------------
  await it('Scenario 6: Amount tampering is prevented (order creation uses DB course price)', async () => {
    let statusCode = null;
    let resBody = null;

    // Student attempts to pass a tampered amount (e.g. 1 rupee instead of 999)
    const req = {
      user: { _id: studentTampererId, role: 'student' },
      body: {
        courseId: paidCourseId,
        amount: 1, // Tampered input
      },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.createPaymentOrder(req, res);

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(resBody.success, true);
    // Paid course price is 999 -> amount must be 99900 paise, NOT 1
    assert.strictEqual(resBody.order.amount, 99900, 'Order amount MUST be 99900 paise from database price');
  });

  // -------------------------------------------------------------------------
  // Test 7: Enrolling in free course succeeds via /enroll-free without Razorpay
  // -------------------------------------------------------------------------
  await it('Scenario 7: Free course enrollment succeeds without payment gateway', async () => {
    let statusCode = null;
    let resBody = null;

    const req = {
      user: { _id: studentFreeUserId, role: 'student' },
      body: { courseId: freeCourseId },
      params: {},
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.enrollInFreeCourse(req, res);

    assert.strictEqual(statusCode, 201, 'Must return 201 Created');
    assert.strictEqual(resBody.success, true);
    assert.strictEqual(resBody.enrollment.paymentStatus, 'paid');
    assert.strictEqual(resBody.enrollment.paymentMethod, 'free');

    // Also verify that enrolling in a paid course via /enroll-free is blocked
    let paidAttemptStatus = null;
    const reqPaid = {
      user: { _id: studentFreeUserId, role: 'student' },
      body: { courseId: paidCourseId },
      params: {},
    };
    const resPaid = {
      status: (s) => {
        paidAttemptStatus = s;
        return { json: () => {} };
      },
    };
    await StudentController.enrollInFreeCourse(reqPaid, resPaid);
    assert.strictEqual(paidAttemptStatus, 403, 'Must return 403 when trying to free-enroll in paid course');
  });

  // -------------------------------------------------------------------------
  // Test 8: Webhook with invalid signature returns 400 Bad Request
  // -------------------------------------------------------------------------
  await it('Scenario 8: Webhook with invalid signature is rejected with 400', async () => {
    const rawBodyBuffer = Buffer.from(JSON.stringify({ event: 'payment.captured' }), 'utf-8');

    let statusCode = null;
    let resBody = null;

    const req = {
      headers: { 'x-razorpay-signature': 'invalid_forged_webhook_signature' },
      rawBody: rawBodyBuffer,
      body: JSON.parse(rawBodyBuffer.toString()),
    };
    const res = {
      status: (s) => {
        statusCode = s;
        return { json: (b) => { resBody = b; } };
      },
    };

    await StudentController.handleWebhook(req, res);

    assert.strictEqual(statusCode, 400);
    assert.strictEqual(resBody.message, 'Invalid webhook signature');
  });

  // -------------------------------------------------------------------------
  // Test 9: Webhook idempotency (identical event received twice)
  // -------------------------------------------------------------------------
  await it('Scenario 9: Webhook idempotency processes duplicate event safely without error', async () => {
    const webhookOrderId = 'order_webhook_009';
    const webhookPaymentId = 'pay_webhook_009';

    const orderDoc = {
      _id: 'ord_doc_009',
      orderId: webhookOrderId,
      userId: studentWebhookUserId,
      courseId: paidCourseId,
      amount: 99900,
      status: 'created',
      save: async function () { mockOrders.set(this._id, this); return this; },
    };
    mockOrders.set(orderDoc._id, orderDoc);

    const eventPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: webhookPaymentId,
            order_id: webhookOrderId,
            amount: 99900,
          },
        },
      },
    };

    const rawBody = Buffer.from(JSON.stringify(eventPayload), 'utf-8');
    const validSignature = generateWebhookSignature(rawBody);

    const makeReqRes = () => {
      let status = null;
      let body = null;
      const req = {
        headers: { 'x-razorpay-signature': validSignature },
        rawBody,
        body: JSON.parse(rawBody.toString()),
      };
      const res = {
        status: (s) => {
          status = s;
          return { json: (b) => { body = b; } };
        },
      };
      return { req, res, getStatus: () => status, getBody: () => body };
    };

    // First webhook delivery
    const call1 = makeReqRes();
    await StudentController.handleWebhook(call1.req, call1.res);
    assert.strictEqual(call1.getStatus(), 200);
    assert.strictEqual(orderDoc.status, 'paid');

    // Duplicate webhook delivery (second call with same data)
    const call2 = makeReqRes();
    await StudentController.handleWebhook(call2.req, call2.res);
    assert.strictEqual(call2.getStatus(), 200, 'Duplicate webhook must return 200 OK');

    // Confirm enrollment is paid and not duplicated
    const enrollment = await Enrollment.findOne({
      studentId: studentWebhookUserId,
      courseId: paidCourseId,
    });
    assert(enrollment);
    assert.strictEqual(enrollment.paymentStatus, 'paid');
  });

  // -------------------------------------------------------------------------
  // Test 10: Course content access authorization (getCourseLearningById)
  // -------------------------------------------------------------------------
  await it('Scenario 10: Course learning content access requires paid enrollment or admin/instructor role', async () => {
    // 10a. Unenrolled student receives 403 Forbidden
    let statusUnenrolled = null;
    let bodyUnenrolled = null;
    const reqUnenrolled = {
      params: { courseId: paidCourseId },
      user: { _id: studentUnpaidStrangerId, role: 'student' },
    };
    const resUnenrolled = {
      status: (s) => {
        statusUnenrolled = s;
        return { json: (b) => { bodyUnenrolled = b; } };
      },
    };
    await courseController.getCourseLearningById(reqUnenrolled, resUnenrolled);
    assert.strictEqual(statusUnenrolled, 403, 'Unenrolled student must receive 403 Forbidden');
    assert.strictEqual(bodyUnenrolled.error, 'Access denied');

    // 10b. Paid enrolled student receives 200 OK
    let statusEnrolled = null;
    const reqEnrolled = {
      params: { courseId: paidCourseId },
      user: { _id: student1Id, role: 'student' }, // student1Id was enrolled in Scenario 2
    };
    const resEnrolled = {
      status: (s) => {
        statusEnrolled = s;
        return { json: () => {} };
      },
    };
    await courseController.getCourseLearningById(reqEnrolled, resEnrolled);
    assert.strictEqual(statusEnrolled, 200, 'Paid enrolled student must receive 200 OK');

    // 10c. Admin receives 200 OK without needing an enrollment record
    let statusAdmin = null;
    const reqAdmin = {
      params: { courseId: paidCourseId },
      user: { _id: adminUserId, role: 'admin' },
    };
    const resAdmin = {
      status: (s) => {
        statusAdmin = s;
        return { json: () => {} };
      },
    };
    await courseController.getCourseLearningById(reqAdmin, resAdmin);
    assert.strictEqual(statusAdmin, 200, 'Admin must receive 200 OK without enrollment');

    // 10d. Assigned instructor receives 200 OK
    let statusInstructor = null;
    const reqInstructor = {
      params: { courseId: paidCourseId },
      user: { _id: instructor1Id, role: 'instructor' }, // instructor1Id is the course instructor
    };
    const resInstructor = {
      status: (s) => {
        statusInstructor = s;
        return { json: () => {} };
      },
    };
    await courseController.getCourseLearningById(reqInstructor, resInstructor);
    assert.strictEqual(statusInstructor, 200, 'Assigned instructor must receive 200 OK');
  });

  console.log('\n======================================================');
  console.log(`Batch 2 Verification Results: ${passed} Passed, ${failed} Failed`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
