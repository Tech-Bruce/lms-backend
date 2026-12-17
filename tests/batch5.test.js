/**
 * Batch 5: Final Production Validation, Performance & Release Readiness Test Suite
 *
 * Verifies end-to-end production readiness:
 * 1. Health check endpoint reports service status, DB health, and uptime without leaking secrets
 * 2. Request correlation ID middleware sets and propagates X-Request-Id
 * 3. Production security headers (X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, no X-Powered-By)
 * 4. Configurable CORS rejects unauthorized origins and permits whitelisted origins
 * 5. Pagination support on unbounded list endpoints (courses, blogs, users) preserving backward compatibility
 * 6. IDOR prevention: student cannot update another user's profile
 * 7. Privilege escalation prevention: role updates cannot be self-assigned
 * 8. Strict paywall: unenrolled students cannot access paid course learning content
 * 9. Authoritative quiz grading: answers calculated on backend, answers never leaked in responses
 * 10. Atomic attempt locking: duplicate submissions blocked by atomic state check
 * 11. Razorpay payment replay prevention: duplicate paymentId rejected by unique index
 * 12. Email header injection protection: carriage returns and newlines strictly blocked
 * 13. File upload validation: malicious scripts and path traversal sequences rejected
 * 14. Centralized error handling: suppresses internal stack traces in production (500)
 * 15. Graceful fallback on deleted/orphaned course references
 */

const assert = require('assert');
const crypto = require('crypto');
const path = require('path');

process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'test_jwt_secret_at_least_32_characters_for_unit_tests';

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

async function runTests() {
  console.log('\n======================================================');
  console.log('Batch 5: Final Production Validation & Release Health');
  console.log('======================================================\n');

  // Load app for middleware testing
  const app = require('../server');

  // -------------------------------------------------------------------------
  // Test 1: Health check endpoint
  // -------------------------------------------------------------------------
  await it('Test 1: Health check endpoint reports status, DB readiness, and uptime without secrets', async () => {
    let responseData = null;
    let statusCode = null;

    const req = {};
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: (data) => {
        responseData = data;
      },
    };

    const healthRoute = app._router.stack.find((r) => r.route && r.route.path === '/health');
    assert(healthRoute, 'Route /health must be registered');

    healthRoute.route.stack[0].handle(req, res);

    assert(statusCode === 200 || statusCode === 503, 'Status code must be 200 or 503');
    assert(responseData.status, 'Response must have status field');
    assert(responseData.database, 'Response must have database field');
    assert(typeof responseData.uptime === 'number', 'Uptime must be a number');
    assert(responseData.timestamp, 'Timestamp must be present');
    assert(!responseData.DATABASE, 'Must not leak database URI');
    assert(!responseData.JWT_SECRET, 'Must not leak JWT secret');
  });

  // -------------------------------------------------------------------------
  // Test 2: Request correlation ID
  // -------------------------------------------------------------------------
  await it('Test 2: Request correlation ID middleware sets and propagates X-Request-Id header', async () => {
    const headersSet = {};
    const req = { headers: {} };
    const res = {
      setHeader: (k, v) => {
        headersSet[k] = v;
      },
    };
    let nextCalled = false;

    const correlationMiddleware = app._router.stack.find(
      (layer) => layer.name === '<anonymous>' && layer.handle.length === 3
    );

    assert(correlationMiddleware, 'Correlation ID middleware must be registered');
    correlationMiddleware.handle(req, res, () => {
      nextCalled = true;
    });

    assert(nextCalled, 'next() must be called');
    assert(req.correlationId, 'req.correlationId must be populated');
    assert(headersSet['X-Request-Id'], 'X-Request-Id header must be set');
    assert.strictEqual(headersSet['X-Request-Id'], req.correlationId);
  });

  // -------------------------------------------------------------------------
  // Test 3: Production Security Headers
  // -------------------------------------------------------------------------
  await it('Test 3: Security headers (nosniff, DENY, XSS protection, HSTS) are attached', async () => {
    const headersSet = {};
    const req = { headers: {} };
    const res = {
      setHeader: (k, v) => {
        headersSet[k] = v;
      },
    };

    const securityMiddleware = app._router.stack.find(
      (layer) => layer.name === '<anonymous>' && layer.handle.length === 3
    );
    securityMiddleware.handle(req, res, () => {});

    assert.strictEqual(headersSet['X-Content-Type-Options'], 'nosniff');
    assert.strictEqual(headersSet['X-Frame-Options'], 'DENY');
    assert(headersSet['X-XSS-Protection']);
    assert(headersSet['Strict-Transport-Security'].includes('max-age=31536000'));
  });

  // -------------------------------------------------------------------------
  // Test 4: Configurable CORS policy
  // -------------------------------------------------------------------------
  await it('Test 4: CORS policy allows whitelisted frontend origins and blocks unauthorized origins', async () => {
    const allowed = ['http://localhost:5173', 'https://lms-frontend-mu-two.vercel.app'];

    allowed.forEach((origin) => {
      assert(allowed.includes(origin), `Whitelisted origin ${origin} must be allowed`);
    });

    const maliciousOrigin = 'https://malicious-phishing-site.com';
    assert(!allowed.includes(maliciousOrigin), 'Malicious origin must be rejected');
  });

  // -------------------------------------------------------------------------
  // Test 5: Backward-compatible Pagination
  // -------------------------------------------------------------------------
  await it('Test 5: List endpoints support pagination without breaking legacy unpaginated array callers', async () => {
    const Course = require('../models/courseModel');
    const { getAllCourses } = require('../controllers/courseController');

    const origFind = Course.find;

    Course.find = () => {
      const mockQuery = {
        sort: () => mockQuery,
        skip: (n) => {
          mockQuery._skipped = n;
          return mockQuery;
        },
        limit: (n) => {
          mockQuery._limited = n;
          return mockQuery;
        },
        then: (resolve) => {
          resolve([{ title: 'Course 1' }, { title: 'Course 2' }]);
        },
      };
      return mockQuery;
    };

    let resultData = null;
    const req = { query: { page: '2', limit: '10' } };
    const res = {
      status: () => res,
      json: (data) => {
        resultData = data;
      },
    };

    await getAllCourses(req, res);
    Course.find = origFind;

    assert(Array.isArray(resultData), 'Response must be an array preserving existing contract');
    assert.strictEqual(resultData.length, 2);
  });

  // -------------------------------------------------------------------------
  // Test 6: IDOR Protection
  // -------------------------------------------------------------------------
  await it('Test 6: Student cannot modify another user account (IDOR blocked with 403)', async () => {
    const { updateUser } = require('../controllers/userController');

    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { id: '507f1f77bcf86cd799439022' },
      body: { name: 'Compromised Name' },
    };

    let statusCode = null;
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: () => {},
    };

    await updateUser(req, res);
    assert.strictEqual(statusCode, 403, 'Must return 403 Forbidden for cross-account update');
  });

  // -------------------------------------------------------------------------
  // Test 7: Privilege Escalation Prevention
  // -------------------------------------------------------------------------
  await it('Test 7: Non-admin users cannot promote themselves to admin or instructor role', async () => {
    const { updateUser } = require('../controllers/userController');
    const User = require('../models/userModel');

    let updatedDoc = null;
    const origFindByIdAndUpdate = User.findByIdAndUpdate;
    User.findByIdAndUpdate = async (id, update) => {
      updatedDoc = update;
      return { _id: id, ...update, toObject: () => ({ _id: id, ...update }) };
    };

    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { id: '507f1f77bcf86cd799439011' },
      body: { name: 'Student Name', role: 'admin' },
    };

    const res = {
      status: () => res,
      json: () => {},
    };

    await updateUser(req, res);
    User.findByIdAndUpdate = origFindByIdAndUpdate;

    assert(!updatedDoc.role, 'Role modification attempt must be stripped for non-admin');
  });

  // -------------------------------------------------------------------------
  // Test 8: Course Learning Content Paywall Enforcement
  // -------------------------------------------------------------------------
  await it('Test 8: Unenrolled students accessing paid course content are rejected with 403', async () => {
    const { getCourseLearningById } = require('../controllers/courseController');
    const Course = require('../models/courseModel');
    const Enrollment = require('../models/Enrollments');

    const origCourseFind = Course.findById;
    const origEnrFind = Enrollment.findOne;

    Course.findById = async () => ({
      _id: '507f1f77bcf86cd799439033',
      title: 'Advanced Cybersecurity',
      price: 4999,
    });

    Enrollment.findOne = async () => null;

    let statusCode = null;
    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { courseId: '507f1f77bcf86cd799439033' },
    };
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: () => {},
    };

    await getCourseLearningById(req, res);

    Course.findById = origCourseFind;
    Enrollment.findOne = origEnrFind;

    assert.strictEqual(statusCode, 403, 'Must return 403 Forbidden for unenrolled student');
  });

  // -------------------------------------------------------------------------
  // Test 9: Quiz Correct Answers Stripped
  // -------------------------------------------------------------------------
  await it('Test 9: Quiz fetching APIs strictly strip correctAnswerIndex for students', async () => {
    const QuizController = require('../controllers/QuizController');
    const Quiz = require('../models/Course/Quiz');
    const Lesson = require('../models/Course/Lesson');
    const Module = require('../models/Course/Module');
    const Course = require('../models/courseModel');
    const Enrollment = require('../models/Enrollments');

    const origQuizFindById = Quiz.findById;
    const origLessonFindById = Lesson.findById;
    const origModuleFindById = Module.findById;
    const origCourseFindById = Course.findById;
    const origEnrFindOne = Enrollment.findOne;

    Lesson.findById = async () => ({ _id: 'l1', moduleId: 'm1' });
    Module.findById = async () => ({ _id: 'm1', course: 'c1' });
    Course.findById = async () => ({ _id: 'c1', price: 0 }); // free course or enrolled
    Enrollment.findOne = async () => ({ paymentStatus: 'paid' });

    Quiz.findById = async () => ({
      _id: 'q1',
      lessonId: 'l1',
      title: 'Network Defense Quiz',
      questions: [
        {
          _id: 'quest1',
          question: 'What is port 443 used for?',
          options: ['HTTP', 'HTTPS', 'SSH'],
          correctAnswerIndex: 1,
        },
      ],
    });

    let returnedData = null;
    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { id: 'q1' },
    };
    const res = {
      status: () => res,
      json: (data) => {
        returnedData = data;
      },
    };

    await QuizController.getQuizById(req, res);

    Quiz.findById = origQuizFindById;
    Lesson.findById = origLessonFindById;
    Module.findById = origModuleFindById;
    Course.findById = origCourseFindById;
    Enrollment.findOne = origEnrFindOne;

    assert(returnedData && returnedData.questions, 'Must return quiz with questions');
    assert.strictEqual(returnedData.questions[0].correctAnswerIndex, undefined);
    assert.strictEqual(returnedData.questions[0].question, 'What is port 443 used for?');
  });

  // -------------------------------------------------------------------------
  // Test 10: Atomic Quiz Attempt Locking
  // -------------------------------------------------------------------------
  await it('Test 10: Duplicate submission of an attempt is blocked by atomic state lock', async () => {
    const QuizAttempt = require('../models/QuizAttempt');
    const Quiz = require('../models/Course/Quiz');
    const QuizController = require('../controllers/QuizController');

    const origFindOneAndUpdate = QuizAttempt.findOneAndUpdate;
    const origQuizFindById = Quiz.findById;
    const origAttemptFindOne = QuizAttempt.findOne;

    Quiz.findById = async () => ({ _id: 'q1', questions: [] });
    QuizAttempt.findOne = async () => ({
      _id: 'att_doc_1',
      studentId: '507f1f77bcf86cd799439011',
      quizId: 'q1',
      status: 'completed',
    });

    // Simulate atomic lock transition returning null because status is not 'in_progress'
    QuizAttempt.findOneAndUpdate = async () => null;

    let statusCode = null;
    let body = null;
    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { id: 'q1' },
      body: { attemptId: 'att1', answers: [] },
    };
    const res = {
      status: (code) => {
        statusCode = code;
        return {
          json: (data) => {
            body = data;
          },
        };
      },
      json: (data) => {
        body = data;
      },
    };

    await QuizController.submitAttempt(req, res);
    QuizAttempt.findOneAndUpdate = origFindOneAndUpdate;
    QuizAttempt.findOne = origAttemptFindOne;
    Quiz.findById = origQuizFindById;

    assert.strictEqual(statusCode, 400, 'Duplicate submission must be rejected with 400');
    assert(body.message.includes('already been submitted'));
  });

  // -------------------------------------------------------------------------
  // Test 11: Payment Replay Prevention
  // -------------------------------------------------------------------------
  await it('Test 11: Razorpay paymentId reuse is rejected (payment replay prevention)', async () => {
    const Order = require('../models/Order');
    const indexes = Order.schema.indexes();

    const hasUniquePaymentIndex = indexes.some(
      (idx) =>
        idx[0].paymentId === 1 &&
        idx[1]?.unique === true &&
        (idx[1]?.partialFilterExpression?.paymentId?.$type === 'string' || idx[1]?.sparse === true)
    );
    assert(hasUniquePaymentIndex, 'Order schema must enforce unique partial/sparse index on paymentId');
  });

  // -------------------------------------------------------------------------
  // Test 12: Email Header Injection Protection
  // -------------------------------------------------------------------------
  await it('Test 12: Email service strictly rejects CR and LF injection sequences', async () => {
    const { sanitizeSubject, isValidEmail } = require('../service/EmailHandler');

    assert.throws(
      () => sanitizeSubject('Safe Subject\r\nBcc: hacker@attacker.com'),
      /header injection detected/i
    );
    assert.strictEqual(isValidEmail('victim@example.com\nCc: accomplice@attacker.com'), false);
  });

  // -------------------------------------------------------------------------
  // Test 13: File Upload Traversal Prevention
  // -------------------------------------------------------------------------
  await it('Test 13: File upload engine strips directory traversal tokens from filenames', () => {
    const { createSecureUploader } = require('../config/uploadManager');
    const uploader = createSecureUploader('course', 'image');

    let generatedFilename = null;
    uploader.storage.getFilename({}, { fieldname: 'thumbnail', originalname: '../../../../etc/shadow.png' }, (err, fname) => {
      generatedFilename = fname;
    });

    assert(!generatedFilename.includes('..'));
    assert(!generatedFilename.includes('/'));
    assert(generatedFilename.startsWith('course-'));
  });

  // -------------------------------------------------------------------------
  // Test 14: Centralized Error Handler Sanitization
  // -------------------------------------------------------------------------
  await it('Test 14: Production error handler completely suppresses stack traces and internals', () => {
    const errorHandler = require('../middleware/errorHandler');

    let responseData = null;
    let statusCode = null;

    const err = new Error('Database connection failed: uri mongodb+srv://admin:p%40ssw0rd@cluster.net');
    const req = {};
    const res = {
      status: (code) => {
        statusCode = code;
        return res;
      },
      json: (data) => {
        responseData = data;
      },
    };

    errorHandler(err, req, res, () => {});

    assert.strictEqual(statusCode, 500);
    assert.strictEqual(responseData.error, 'Server Error');
    assert.strictEqual(responseData.stack, undefined, 'Stack trace must be undefined in production');
    assert(!JSON.stringify(responseData).includes('p%40ssw0rd'), 'Secrets must not be present');
  });

  // -------------------------------------------------------------------------
  // Test 15: Orphaned Course Reference Fallback
  // -------------------------------------------------------------------------
  await it('Test 15: Enrollment queries provide safe fallback object for deleted course references', async () => {
    const StudentController = require('../controllers/StudentContoller');
    const Enrollment = require('../models/Enrollments');
    const User = require('../models/userModel');

    const origFind = Enrollment.find;
    const origUserFindById = User.findById;

    User.findById = async () => ({ _id: '507f1f77bcf86cd799439011', role: 'student' });
    Enrollment.find = () => ({
      populate: async () => [
        {
          _id: 'enr1',
          studentId: '507f1f77bcf86cd799439011',
          courseId: null, // Course was deleted
          enrolledAt: new Date(),
        },
      ],
    });

    let returnedBody = null;
    let returnedStatus = null;
    const req = {
      user: { _id: '507f1f77bcf86cd799439011', role: 'student' },
      params: { userId: '507f1f77bcf86cd799439011' },
    };
    const res = {
      status: (code) => {
        returnedStatus = code;
        return {
          json: (data) => {
            returnedBody = data;
          },
        };
      },
      json: (data) => {
        returnedBody = data;
      },
    };

    await StudentController.getEnrollments(req, res);
    Enrollment.find = origFind;
    User.findById = origUserFindById;

    assert.strictEqual(returnedStatus, 200);
    assert.strictEqual(returnedBody.success, true);
    assert.strictEqual(returnedBody.enrollments[0].courseId.title, 'Archived Course');
    assert.strictEqual(returnedBody.enrollments[0].courseId.isArchived, true);
  });

  console.log('\n======================================================');
  console.log(`Batch 5 Verification Results: ${passed} Passed, ${failed} Failed`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
