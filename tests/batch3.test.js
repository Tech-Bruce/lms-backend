/**
 * Batch 3: Quiz Security & Assessment Integrity Automated Verification Test Suite
 *
 * Verifies all 14 mandatory Batch 3 test scenarios:
 * 1. Student requests a quiz without authentication -> rejected (401/error)
 * 2. Student requests a quiz without course enrollment -> rejected (403 Forbidden)
 * 3. Student fetches quiz questions -> correctAnswerIndex must NEVER appear in response
 * 4. Student submits fabricated score/percentage -> backend calculates authoritative score
 * 5. Student submits invalid question index -> rejected (400 Bad Request)
 * 6. Student submits invalid answer index (out of bounds) -> rejected (400 Bad Request)
 * 7. Student submits another student's attempt ID -> rejected (403 Forbidden)
 * 8. Student submits the same attempt twice -> rejected / duplicate prevented (atomic state lock)
 * 9. Student exceeds configured attempt limit -> rejected (403 Forbidden)
 * 10. Student submits after time limit -> rejected when time limit exceeded (400 Bad Request)
 * 11. Instructor modifies a quiz for course they are not assigned to -> rejected (403 Forbidden)
 * 12. Authorized instructor creates and updates their own quiz -> succeeds (201 / 200)
 * 13. Admin accesses authorized quiz-management functionality -> succeeds
 * 14. Verify historical quiz results remain accessible and unchanged
 */

const assert = require('assert');

process.env.NODE_ENV = 'test';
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

// In-Memory Database Stores
const mockQuizzes = new Map();
const mockLessons = new Map();
const mockModules = new Map();
const mockCourses = new Map();
const mockEnrollments = new Map();
const mockAttempts = new Map();
const mockProgress = new Map();
const mockAssigns = new Map();

// Valid 24-character hex ObjectIds
const courseAId = '507f1f77bcf86cd799439101';
const courseBId = '507f1f77bcf86cd799439102';

const moduleAId = '507f1f77bcf86cd799439201';
const moduleBId = '507f1f77bcf86cd799439202';

const lessonAId = '507f1f77bcf86cd799439301';
const lessonBId = '507f1f77bcf86cd799439302';

const quizAId = '507f1f77bcf86cd799439401';
const quizBId = '507f1f77bcf86cd799439402';
const timedQuizId = '507f1f77bcf86cd799439403';

const enrolledStudentId = '507f1f77bcf86cd799439501';
const unenrolledStudentId = '507f1f77bcf86cd799439502';
const attackerStudentId = '507f1f77bcf86cd799439503';
const instructorAId = '507f1f77bcf86cd799439504';
const instructorBId = '507f1f77bcf86cd799439505';
const adminUserId = '507f1f77bcf86cd799439506';

// Seed Course A (Instructor A)
mockCourses.set(courseAId, {
  _id: courseAId,
  title: 'Defensive Security & Blue Teaming',
  price: 499,
  instructor: instructorAId,
});

// Seed Course B (Instructor B)
mockCourses.set(courseBId, {
  _id: courseBId,
  title: 'Cloud Infrastructure Security',
  price: 599,
  instructor: instructorBId,
});

// Modules
mockModules.set(moduleAId, { _id: moduleAId, course: courseAId, title: 'Network Defense' });
mockModules.set(moduleBId, { _id: moduleBId, course: courseBId, title: 'AWS Cloud Trail' });

// Lessons
mockLessons.set(lessonAId, { _id: lessonAId, moduleId: moduleAId, title: 'Firewall Rules' });
mockLessons.set(lessonBId, { _id: lessonBId, moduleId: moduleBId, title: 'IAM Roles' });

// Quiz A (Untimed, 2 questions, passingScore 50%, maxAttempts 2)
mockQuizzes.set(quizAId, {
  _id: quizAId,
  title: 'Firewall Mastery Quiz',
  lessonId: lessonAId,
  passingScore: 50,
  maxAttempts: 2,
  timeLimit: null,
  questions: [
    {
      _id: 'q1',
      question: 'Which OSI layer does a packet filtering firewall inspect?',
      options: ['Layer 1', 'Layer 2', 'Layer 3 & 4', 'Layer 7'],
      correctAnswerIndex: 2, // Layer 3 & 4
    },
    {
      _id: 'q2',
      question: 'What is the default policy in a secure firewall configuration?',
      options: ['Allow All', 'Deny All', 'Forward to Router', 'Log Only'],
      correctAnswerIndex: 1, // Deny All
    },
  ],
});

// Timed Quiz (1 minute limit)
mockQuizzes.set(timedQuizId, {
  _id: timedQuizId,
  title: 'Rapid Response Timed Assessment',
  lessonId: lessonAId,
  passingScore: 70,
  maxAttempts: 3,
  timeLimit: 1, // 1 minute
  questions: [
    {
      _id: 'tq1',
      question: 'What port does HTTPS use?',
      options: ['80', '443', '22', '8080'],
      correctAnswerIndex: 1,
    },
  ],
});

// Student Enrollment in Course A
mockEnrollments.set(`${enrolledStudentId}_${courseAId}`, {
  studentId: enrolledStudentId,
  courseId: courseAId,
  paymentStatus: 'paid',
});

// Mock Mongoose models
const Quiz = require('../models/Course/Quiz');
const Lesson = require('../models/Course/Lesson');
const Module = require('../models/Course/Module');
const Course = require('../models/courseModel');
const Enrollment = require('../models/Enrollments');
const QuizAttempt = require('../models/QuizAttempt');
const LessonProgress = require('../models/LessonProgress');
const Assign = require('../models/Assign');

Quiz.findById = async (id) => mockQuizzes.get(id ? id.toString() : '') || null;
Quiz.find = async (query) => {
  const res = [];
  for (const q of mockQuizzes.values()) {
    if (query.lessonId && q.lessonId.toString() === query.lessonId.toString()) {
      res.push(q);
    }
  }
  return res;
};
Quiz.findByIdAndUpdate = async (id, update) => {
  const q = mockQuizzes.get(id.toString());
  if (!q) return null;
  Object.assign(q, update);
  return q;
};
Quiz.findByIdAndDelete = async (id) => {
  const q = mockQuizzes.get(id.toString());
  if (q) mockQuizzes.delete(id.toString());
  return q;
};
Quiz.prototype.save = async function () {
  if (!this._id) {
    this._id = `507f1f77bcf86cd7994394${Math.floor(10 + Math.random() * 89)}`;
  }
  mockQuizzes.set(this._id.toString(), this);
  return this;
};

Lesson.findById = async (id) => mockLessons.get(id ? id.toString() : '') || null;
Module.findById = async (id) => mockModules.get(id ? id.toString() : '') || null;
Course.findById = async (id) => mockCourses.get(id ? id.toString() : '') || null;

Enrollment.findOne = async (query) => {
  const key = `${query.studentId}_${query.courseId}`;
  const enr = mockEnrollments.get(key);
  if (!enr) return null;
  if (query.paymentStatus && enr.paymentStatus !== query.paymentStatus) return null;
  return enr;
};

Assign.findOne = async (query) => {
  const key = `${query.instructorId}_${query.courseId}`;
  return mockAssigns.get(key) || null;
};

LessonProgress.findOneAndUpdate = async (query, update, opts) => {
  const key = `${query.userId}_${query.lessonId}`;
  let p = mockProgress.get(key);
  if (!p) {
    p = { ...query, ...update };
    mockProgress.set(key, p);
  } else {
    Object.assign(p, update);
  }
  return p;
};

QuizAttempt.findOne = async (query) => {
  for (const att of mockAttempts.values()) {
    let match = true;
    if (query.attemptId && att.attemptId !== query.attemptId) match = false;
    if (query.studentId && att.studentId.toString() !== query.studentId.toString()) match = false;
    if (query.quizId && att.quizId.toString() !== query.quizId.toString()) match = false;
    if (query.status && att.status !== query.status) match = false;
    if (match) return att;
  }
  return null;
};

QuizAttempt.findOneAndUpdate = async (query, update) => {
  for (const att of mockAttempts.values()) {
    let match = true;
    if (query._id && att._id !== query._id) match = false;
    if (query.status && att.status !== query.status) match = false;
    if (match) {
      Object.assign(att, update);
      return att;
    }
  }
  return null;
};

QuizAttempt.countDocuments = async (query) => {
  let count = 0;
  for (const att of mockAttempts.values()) {
    let match = true;
    if (query.studentId && att.studentId.toString() !== query.studentId.toString()) match = false;
    if (query.quizId && att.quizId.toString() !== query.quizId.toString()) match = false;
    if (query.status && att.status !== query.status) match = false;
    if (match) count++;
  }
  return count;
};

QuizAttempt.create = async (data) => {
  const doc = {
    _id: `att_db_${Date.now()}_${Math.random()}`,
    ...data,
    save: async function () {
      mockAttempts.set(this._id, this);
      return this;
    },
  };
  mockAttempts.set(doc._id, doc);
  return doc;
};

QuizAttempt.find = (query) => {
  const list = [];
  for (const att of mockAttempts.values()) {
    let match = true;
    if (query.quizId && att.quizId.toString() !== query.quizId.toString()) match = false;
    if (query.studentId && att.studentId.toString() !== query.studentId.toString()) match = false;
    if (match) list.push(att);
  }
  return {
    sort: () => Promise.resolve(list),
  };
};

async function runTests() {
  console.log('\n======================================================');
  console.log('Batch 3: Quiz Security & Assessment Integrity Test Suite');
  console.log('======================================================\n');

  const QuizController = require('../controllers/QuizController');

  // -------------------------------------------------------------------------
  // Test 1: Student requests a quiz without authentication -> rejected
  // -------------------------------------------------------------------------
  await it('Scenario 1: Unauthenticated request to start a quiz attempt is rejected (401)', async () => {
    let status = null;
    let body = null;
    const req = { params: { id: quizAId }, user: null };
    const res = {
      status: (s) => { status = s; return { json: (b) => { body = b; } }; },
    };
    await QuizController.startAttempt(req, res);
    assert.strictEqual(status, 401, 'Must reject unauthenticated quiz attempt start');
    assert.strictEqual(body.success, false);
  });

  // -------------------------------------------------------------------------
  // Test 2: Student requests a quiz without course enrollment -> rejected (403)
  // -------------------------------------------------------------------------
  await it('Scenario 2: Unenrolled student attempting to start quiz is rejected with 403 Forbidden', async () => {
    let status = null;
    let body = null;
    const req = {
      params: { id: quizAId },
      user: { _id: unenrolledStudentId, role: 'student' },
    };
    const res = {
      status: (s) => { status = s; return { json: (b) => { body = b; } }; },
    };
    await QuizController.startAttempt(req, res);
    assert.strictEqual(status, 403, 'Must return 403 Forbidden for unenrolled student');
    assert.strictEqual(body.success, false);
    assert(body.message.includes('enrolled in the course'));
  });

  // -------------------------------------------------------------------------
  // Test 3: Student fetches quiz questions -> correctAnswerIndex must not appear
  // -------------------------------------------------------------------------
  await it('Scenario 3: Student fetching quiz questions NEVER receives correctAnswerIndex', async () => {
    let status = null;
    let body = null;
    const req = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
    };
    const res = {
      status: (s) => { status = s; return { json: (b) => { body = b; } }; },
    };
    await QuizController.getQuizById(req, res);
    assert.strictEqual(status, 200);
    assert(body.questions && body.questions.length > 0);
    body.questions.forEach((q, idx) => {
      assert.strictEqual(
        q.correctAnswerIndex,
        undefined,
        `Question ${idx + 1} must NOT expose correctAnswerIndex to student`
      );
      assert(q.question, 'Question text must be present');
      assert(Array.isArray(q.options), 'Question options must be present');
    });
  });

  // -------------------------------------------------------------------------
  // Test 4: Student submits fabricated score -> backend calculates authoritative score
  // -------------------------------------------------------------------------
  let validAttemptAId = null;

  await it('Scenario 4: Backend authoritative grading ignores client-supplied score and calculates truth', async () => {
    // 4a. Start attempt
    let startStatus = null;
    let startBody = null;
    const reqStart = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
    };
    const resStart = {
      status: (s) => { startStatus = s; return { json: (b) => { startBody = b; } }; },
    };
    await QuizController.startAttempt(reqStart, resStart);
    assert.strictEqual(startStatus, 201);
    validAttemptAId = startBody.attempt.attemptId;

    // 4b. Student attempts to submit fabricated 100% score with wrong answers
    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: validAttemptAId,
        score: 100, // Fabricated score
        percentage: 100, // Fabricated percentage
        passed: true, // Fabricated passed status
        answers: {
          0: 2, // Correct answer for Q1
          1: 0, // WRONG answer for Q2 (correct is 1)
        },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };

    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 200);
    assert.strictEqual(submitBody.success, true);
    // Real score: 1 out of 2 (50%), which meets the 50% passing threshold for Quiz A
    assert.strictEqual(submitBody.results.score, 1, 'Score must be 1 (authoritatively calculated)');
    assert.strictEqual(submitBody.results.maximumScore, 2);
    assert.strictEqual(submitBody.results.percentage, 50, 'Percentage must be 50%, NOT fabricated 100%');
    assert.strictEqual(submitBody.results.passed, true);
  });

  // -------------------------------------------------------------------------
  // Test 5: Student submits invalid question index -> rejected (400)
  // -------------------------------------------------------------------------
  await it('Scenario 5: Submitting malformed question index format is rejected with 400', async () => {
    // Start fresh attempt
    const reqStart = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
    };
    let startBody = null;
    const resStart = {
      status: () => ({ json: (b) => { startBody = b; } }),
    };
    await QuizController.startAttempt(reqStart, resStart);
    const attempt2Id = startBody.attempt.attemptId;

    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: attempt2Id,
        answers: {
          'invalid_non_numeric_key': 1,
        },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 400);
    assert.strictEqual(submitBody.success, false);
    assert(submitBody.message.includes('Invalid question index format'));
  });

  // -------------------------------------------------------------------------
  // Test 6: Student submits invalid answer index (out of bounds) -> rejected (400)
  // -------------------------------------------------------------------------
  await it('Scenario 6: Submitting out-of-bounds answer option is rejected with 400', async () => {
    // Find active attempt for student
    const activeAtt = await QuizAttempt.findOne({
      studentId: enrolledStudentId,
      quizId: quizAId,
      status: 'in_progress',
    });

    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: activeAtt.attemptId,
        answers: {
          0: 99, // Question 1 only has 4 options (0, 1, 2, 3). Option 99 is invalid!
        },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 400);
    assert.strictEqual(submitBody.success, false);
    assert(submitBody.message.includes('Invalid answer index'));
  });

  // -------------------------------------------------------------------------
  // Test 7: Student submits another student's attempt ID -> rejected (403)
  // -------------------------------------------------------------------------
  await it('Scenario 7: Submitting an attempt belonging to another student returns 403 Forbidden', async () => {
    // Attempt belongs to enrolledStudentId. Attacker student attempts submission.
    const activeAtt = await QuizAttempt.findOne({
      studentId: enrolledStudentId,
      quizId: quizAId,
      status: 'in_progress',
    });

    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: attackerStudentId, role: 'student' },
      body: {
        attemptId: activeAtt.attemptId,
        answers: { 0: 2, 1: 1 },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 403);
    assert.strictEqual(submitBody.success, false);
    assert(submitBody.message.includes('Attempt does not belong to you'));
  });

  // -------------------------------------------------------------------------
  // Test 8: Student submits the same attempt twice -> duplicate rejected
  // -------------------------------------------------------------------------
  await it('Scenario 8: Submitting the same attempt a second time is rejected (atomic lock)', async () => {
    // validAttemptAId was already finalized in Scenario 4
    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: validAttemptAId,
        answers: { 0: 2, 1: 1 },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 400);
    assert.strictEqual(submitBody.success, false);
    assert(submitBody.message.includes('already been submitted or is no longer active'));
  });

  // -------------------------------------------------------------------------
  // Test 9: Student exceeds configured attempt limit -> rejected (403)
  // -------------------------------------------------------------------------
  await it('Scenario 9: Exceeding maximum allowed attempts returns 403 Forbidden', async () => {
    // Complete the second attempt to hit maxAttempts (2)
    const activeAtt = await QuizAttempt.findOne({
      studentId: enrolledStudentId,
      quizId: quizAId,
      status: 'in_progress',
    });
    const reqSubmit = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: activeAtt.attemptId,
        answers: { 0: 2, 1: 1 },
      },
    };
    const resSubmit = {
      status: () => ({ json: () => {} }),
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);

    // Now 2 attempts are completed. Attempting to start attempt #3 must be blocked!
    let startStatus = null;
    let startBody = null;
    const reqStart3 = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
    };
    const resStart3 = {
      status: (s) => { startStatus = s; return { json: (b) => { startBody = b; } }; },
    };
    await QuizController.startAttempt(reqStart3, resStart3);
    assert.strictEqual(startStatus, 403, 'Must return 403 when max attempts exceeded');
    assert.strictEqual(startBody.success, false);
    assert(startBody.message.includes('Maximum attempt limit (2) reached'));
  });

  // -------------------------------------------------------------------------
  // Test 10: Student submits after time limit -> rejected when expired
  // -------------------------------------------------------------------------
  await it('Scenario 10: Submitting an attempt after time limit has expired returns 400', async () => {
    // Start attempt on timed quiz (timeLimit: 1 minute)
    let startStatus = null;
    let startBody = null;
    const reqStart = {
      params: { id: timedQuizId },
      user: { _id: enrolledStudentId, role: 'student' },
    };
    const resStart = {
      status: (s) => { startStatus = s; return { json: (b) => { startBody = b; } }; },
    };
    await QuizController.startAttempt(reqStart, resStart);
    assert.strictEqual(startStatus, 201);
    const timedAttemptId = startBody.attempt.attemptId;

    // Simulate clock advancing 5 minutes in the past
    const attDoc = await QuizAttempt.findOne({ attemptId: timedAttemptId });
    attDoc.startedAt = new Date(Date.now() - 5 * 60 * 1000); // 5 minutes ago

    let submitStatus = null;
    let submitBody = null;
    const reqSubmit = {
      params: { id: timedQuizId },
      user: { _id: enrolledStudentId, role: 'student' },
      body: {
        attemptId: timedAttemptId,
        answers: { 0: 1 },
      },
    };
    const resSubmit = {
      status: (s) => { submitStatus = s; return { json: (b) => { submitBody = b; } }; },
    };
    await QuizController.submitAttempt(reqSubmit, resSubmit);
    assert.strictEqual(submitStatus, 400);
    assert.strictEqual(submitBody.success, false);
    assert(submitBody.message.includes('Time limit exceeded'));
  });

  // -------------------------------------------------------------------------
  // Test 11: Instructor modifies quiz belonging to another instructor -> rejected
  // -------------------------------------------------------------------------
  await it('Scenario 11: Instructor modifying a quiz for unassigned course is rejected with 403', async () => {
    // Instructor B attempts to update Quiz A (Course A belongs to Instructor A)
    let updateStatus = null;
    let updateBody = null;
    const reqUpdate = {
      params: { id: quizAId },
      user: { _id: instructorBId, role: 'instructor' },
      body: { title: 'Hacked Title' },
    };
    const resUpdate = {
      status: (s) => { updateStatus = s; return { json: (b) => { updateBody = b; } }; },
    };
    await QuizController.updateQuiz(reqUpdate, resUpdate);
    assert.strictEqual(updateStatus, 403);
    assert.strictEqual(updateBody.error, 'You do not have permission to update quizzes for this course.');
  });

  // -------------------------------------------------------------------------
  // Test 12: Authorized instructor creates and updates their own quiz -> succeeds
  // -------------------------------------------------------------------------
  let newInstructorQuizId = null;

  await it('Scenario 12: Authorized instructor creates and updates quiz for assigned course', async () => {
    // 12a. Create quiz for Lesson A (Course A) by Instructor A
    let createStatus = null;
    let createBody = null;
    const reqCreate = {
      user: { _id: instructorAId, role: 'instructor' },
      body: {
        title: 'Intrusion Detection Basics',
        lessonId: lessonAId,
        passingScore: 80,
        maxAttempts: 3,
        questions: [
          {
            question: 'What is a signature-based IDS?',
            options: ['Detects known attack patterns', 'Detects novel zero-days', 'Reboots firewall'],
            correctAnswerIndex: 0,
          },
        ],
      },
    };
    const resCreate = {
      status: (s) => { createStatus = s; return { json: (b) => { createBody = b; } }; },
    };
    await QuizController.createQuiz(reqCreate, resCreate);
    assert.strictEqual(createStatus, 201);
    assert(createBody._id);
    newInstructorQuizId = createBody._id.toString();
    mockQuizzes.set(newInstructorQuizId, createBody);

    // 12b. Update the quiz by Instructor A
    let updateStatus = null;
    let updateBody = null;
    const reqUpdate = {
      params: { id: newInstructorQuizId },
      user: { _id: instructorAId, role: 'instructor' },
      body: { title: 'Advanced Intrusion Detection Systems (Updated)' },
    };
    const resUpdate = {
      status: (s) => { updateStatus = s; return { json: (b) => { updateBody = b; } }; },
    };
    await QuizController.updateQuiz(reqUpdate, resUpdate);
    assert.strictEqual(updateStatus, 200);
    assert.strictEqual(updateBody.title, 'Advanced Intrusion Detection Systems (Updated)');
  });

  // -------------------------------------------------------------------------
  // Test 13: Admin accesses authorized quiz-management functionality -> succeeds
  // -------------------------------------------------------------------------
  await it('Scenario 13: Admin has universal authorization to manage any quiz', async () => {
    let updateStatus = null;
    let updateBody = null;
    const reqAdmin = {
      params: { id: newInstructorQuizId },
      user: { _id: adminUserId, role: 'admin' },
      body: { title: 'Admin Certified IDS Quiz' },
    };
    const resAdmin = {
      status: (s) => { updateStatus = s; return { json: (b) => { updateBody = b; } }; },
    };
    await QuizController.updateQuiz(reqAdmin, resAdmin);
    assert.strictEqual(updateStatus, 200);
    assert.strictEqual(updateBody.title, 'Admin Certified IDS Quiz');
  });

  // -------------------------------------------------------------------------
  // Test 14: Historical quiz results remain accessible and unchanged
  // -------------------------------------------------------------------------
  await it('Scenario 14: Historical attempts remain persistently accessible and unchanged', async () => {
    let getStatus = null;
    let getBody = null;
    const reqAttempts = {
      params: { id: quizAId },
      user: { _id: enrolledStudentId, role: 'student' },
      query: {},
    };
    const resAttempts = {
      status: (s) => { getStatus = s; return { json: (b) => { getBody = b; } }; },
    };
    await QuizController.getAttempts(reqAttempts, resAttempts);
    assert.strictEqual(getStatus, 200);
    assert.strictEqual(getBody.success, true);
    assert(Array.isArray(getBody.attempts));
    assert.strictEqual(getBody.attempts.length, 2, 'Must preserve exactly 2 historical attempts');
    // Verify first attempt score remained 50%
    const firstAttempt = getBody.attempts.find((a) => a.attemptId === validAttemptAId);
    assert(firstAttempt, 'First attempt must exist in historical records');
    assert.strictEqual(firstAttempt.score, 1);
    assert.strictEqual(firstAttempt.percentage, 50);
    assert.strictEqual(firstAttempt.passed, true);
  });

  console.log('\n======================================================');
  console.log(`Batch 3 Verification Results: ${passed} Passed, ${failed} Failed`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
