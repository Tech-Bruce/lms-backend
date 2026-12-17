const Quiz = require('../models/Course/Quiz');
const Lesson = require('../models/Course/Lesson');
const Module = require('../models/Course/Module');
const Course = require('../models/courseModel');
const Enrollment = require('../models/Enrollments');
const QuizAttempt = require('../models/QuizAttempt');
const LessonProgress = require('../models/LessonProgress');
const crypto = require('crypto');

// Helper to trace Course document from a Lesson ID
const getCourseByLessonId = async (lessonId) => {
  if (!lessonId) return null;
  const lesson = await Lesson.findById(lessonId);
  if (!lesson || !lesson.moduleId) return null;
  const moduleDoc = await Module.findById(lesson.moduleId);
  if (!moduleDoc || !moduleDoc.course) return null;
  const course = await Course.findById(moduleDoc.course);
  return course;
};

// Helper to check user course authorization (Admin, Assigned Instructor, Enrolled Student)
const checkCourseAccess = async (user, course) => {
  if (!user) return { allowed: false, reason: 'unauthenticated' };
  if (user.role === 'admin') return { allowed: true, role: 'admin' };

  if (user.role === 'instructor') {
    const isDirect = course.instructor && course.instructor.toString() === user._id.toString();
    if (isDirect) return { allowed: true, role: 'instructor' };
    try {
      const Assign = require('../models/Assign');
      const hasAssignment = await Assign.findOne({ instructorId: user._id, courseId: course._id });
      if (hasAssignment) return { allowed: true, role: 'instructor' };
    } catch (e) {
      // ignore
    }
    return { allowed: false, reason: 'instructor_not_assigned' };
  }

  // Student role: must have paid enrollment or free course
  if (course.price === 0) {
    return { allowed: true, role: 'student' };
  }

  const enrollment = await Enrollment.findOne({
    studentId: user._id,
    courseId: course._id,
    paymentStatus: 'paid',
  });

  if (enrollment) {
    return { allowed: true, role: 'student' };
  }

  return { allowed: false, reason: 'not_enrolled' };
};

// Helper to validate question structure
const validateQuestions = (questions) => {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { valid: false, message: 'Quiz must contain at least one question.' };
  }

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.question || typeof q.question !== 'string' || !q.question.trim()) {
      return { valid: false, message: `Question ${i + 1} text is required.` };
    }
    if (!Array.isArray(q.options) || q.options.length < 2) {
      return { valid: false, message: `Question ${i + 1} must have at least 2 options.` };
    }
    for (let j = 0; j < q.options.length; j++) {
      if (typeof q.options[j] !== 'string' || !q.options[j].trim()) {
        return { valid: false, message: `Option ${j + 1} in question ${i + 1} cannot be empty.` };
      }
    }
    if (
      typeof q.correctAnswerIndex !== 'number' ||
      !Number.isInteger(q.correctAnswerIndex) ||
      q.correctAnswerIndex < 0 ||
      q.correctAnswerIndex >= q.options.length
    ) {
      return {
        valid: false,
        message: `Question ${i + 1} has an invalid correct answer index. Must be between 0 and ${q.options.length - 1}.`,
      };
    }
  }

  return { valid: true };
};

// Helper to sanitize quiz questions for student responses (never leak correctAnswerIndex)
const sanitizeQuizForStudent = (quiz) => {
  const quizObj = quiz.toObject ? quiz.toObject() : { ...quiz };
  return {
    _id: quizObj._id,
    title: quizObj.title,
    lessonId: quizObj.lessonId,
    passingScore: quizObj.passingScore || 70,
    maxAttempts: quizObj.maxAttempts || 3,
    timeLimit: quizObj.timeLimit || null,
    questions: (quizObj.questions || []).map((q, idx) => ({
      _id: q._id || idx,
      questionIndex: idx,
      question: q.question,
      options: q.options,
    })),
  };
};

const QuizController = {
  // CREATE QUIZ (Admin / Assigned Instructor)
  createQuiz: async (req, res) => {
    try {
      const { title, lessonId, questions, passingScore, maxAttempts, timeLimit } = req.body;

      if (!title || !lessonId) {
        return res.status(400).json({ error: 'Quiz title and lesson ID are required.' });
      }

      const course = await getCourseByLessonId(lessonId);
      if (!course) {
        return res.status(404).json({ error: 'Associated course or lesson not found.' });
      }

      // Check instructor/admin authorization
      const access = await checkCourseAccess(req.user, course);
      if (!access.allowed || (access.role !== 'admin' && access.role !== 'instructor')) {
        return res.status(403).json({ error: 'You do not have permission to create quizzes for this course.' });
      }

      // Validate question structure
      const validation = validateQuestions(questions);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.message });
      }

      const quiz = new Quiz({
        title,
        lessonId,
        questions,
        passingScore: passingScore || 70,
        maxAttempts: maxAttempts || 3,
        timeLimit: timeLimit || null,
      });

      await quiz.save();
      res.status(201).json(quiz);
    } catch (error) {
      console.error('Create quiz error:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // GET QUIZZES BY LESSON (Protected: Strips correctAnswerIndex for students)
  getQuizzesByLesson: async (req, res) => {
    const { lessonId } = req.params;
    try {
      const course = await getCourseByLessonId(lessonId);
      if (!course) {
        return res.status(404).json({ error: 'Associated course not found.' });
      }

      const access = await checkCourseAccess(req.user, course);
      if (!access.allowed) {
        return res.status(403).json({ error: 'You must be enrolled in this course to access its quizzes.' });
      }

      const quizzes = await Quiz.find({ lessonId });

      // If admin or assigned instructor, return full quiz data for authoring/editing
      if (access.role === 'admin' || access.role === 'instructor') {
        return res.status(200).json(quizzes);
      }

      // For students: Project out correctAnswerIndex completely
      const sanitized = quizzes.map((q) => sanitizeQuizForStudent(q));
      res.status(200).json(sanitized);
    } catch (error) {
      console.error('Get quizzes by lesson error:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // GET QUIZ BY ID (Protected: Strips correctAnswerIndex for students)
  getQuizById: async (req, res) => {
    const { id } = req.params;
    try {
      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ error: 'Quiz not found' });
      }

      const course = await getCourseByLessonId(quiz.lessonId);
      if (!course) {
        return res.status(404).json({ error: 'Associated course not found.' });
      }

      const access = await checkCourseAccess(req.user, course);
      if (!access.allowed) {
        return res.status(403).json({ error: 'You must be enrolled in this course to access this quiz.' });
      }

      // Admin or assigned instructor sees full quiz for editing
      if (access.role === 'admin' || access.role === 'instructor') {
        return res.status(200).json(quiz);
      }

      // Student gets sanitized quiz without answers
      res.status(200).json(sanitizeQuizForStudent(quiz));
    } catch (error) {
      console.error('Get quiz by id error:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // UPDATE QUIZ (Admin / Assigned Instructor)
  updateQuiz: async (req, res) => {
    const { id } = req.params;
    const { title, lessonId, questions, passingScore, maxAttempts, timeLimit } = req.body;
    try {
      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ error: 'Quiz not found' });
      }

      const course = await getCourseByLessonId(quiz.lessonId);
      if (!course) {
        return res.status(404).json({ error: 'Associated course not found.' });
      }

      const access = await checkCourseAccess(req.user, course);
      if (!access.allowed || (access.role !== 'admin' && access.role !== 'instructor')) {
        return res.status(403).json({ error: 'You do not have permission to update quizzes for this course.' });
      }

      if (questions) {
        const validation = validateQuestions(questions);
        if (!validation.valid) {
          return res.status(400).json({ error: validation.message });
        }
      }

      const updatePayload = {};
      if (title !== undefined) updatePayload.title = title;
      if (lessonId !== undefined) updatePayload.lessonId = lessonId;
      if (questions !== undefined) updatePayload.questions = questions;
      if (passingScore !== undefined) updatePayload.passingScore = passingScore;
      if (maxAttempts !== undefined) updatePayload.maxAttempts = maxAttempts;
      if (timeLimit !== undefined) updatePayload.timeLimit = timeLimit;

      const updatedQuiz = await Quiz.findByIdAndUpdate(id, updatePayload, { new: true });
      res.status(200).json(updatedQuiz);
    } catch (error) {
      console.error('Update quiz error:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // DELETE QUIZ (Admin / Assigned Instructor)
  deleteQuiz: async (req, res) => {
    const { id } = req.params;
    try {
      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ error: 'Quiz not found' });
      }

      const course = await getCourseByLessonId(quiz.lessonId);
      if (course) {
        const access = await checkCourseAccess(req.user, course);
        if (!access.allowed || (access.role !== 'admin' && access.role !== 'instructor')) {
          return res.status(403).json({ error: 'You do not have permission to delete quizzes for this course.' });
        }
      }

      await Quiz.findByIdAndDelete(id);
      res.status(204).send();
    } catch (error) {
      console.error('Delete quiz error:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // START QUIZ ATTEMPT (Authenticated Student)
  startAttempt: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user ? req.user._id : null;

      if (!userId) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }

      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ success: false, message: 'Quiz not found' });
      }

      const course = await getCourseByLessonId(quiz.lessonId);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course associated with quiz not found' });
      }

      const access = await checkCourseAccess(req.user, course);
      if (!access.allowed) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. You must be enrolled in the course to attempt this quiz.',
        });
      }

      const maxAttempts = quiz.maxAttempts || 3;
      const completedCount = await QuizAttempt.countDocuments({
        studentId: userId,
        quizId: quiz._id,
        status: 'completed',
      });

      if (completedCount >= maxAttempts) {
        return res.status(403).json({
          success: false,
          message: `Maximum attempt limit (${maxAttempts}) reached for this quiz.`,
          attemptsUsed: completedCount,
          maxAttempts,
        });
      }

      // Check for an active in_progress attempt
      let activeAttempt = await QuizAttempt.findOne({
        studentId: userId,
        quizId: quiz._id,
        status: 'in_progress',
      });

      if (activeAttempt) {
        if (quiz.timeLimit && quiz.timeLimit > 0) {
          const elapsedMinutes = (Date.now() - new Date(activeAttempt.startedAt).getTime()) / (1000 * 60);
          if (elapsedMinutes > quiz.timeLimit) {
            activeAttempt.status = 'expired';
            await activeAttempt.save();
            activeAttempt = null;
          }
        }
      }

      if (activeAttempt) {
        return res.status(200).json({
          success: true,
          message: 'Active attempt resumed',
          attempt: {
            attemptId: activeAttempt.attemptId,
            quizId: quiz._id,
            startedAt: activeAttempt.startedAt,
            timeLimit: quiz.timeLimit,
            maxAttempts,
            attemptsUsed: completedCount,
            attemptsRemaining: maxAttempts - completedCount,
          },
        });
      }

      const attemptId = `att_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const newAttempt = await QuizAttempt.create({
        attemptId,
        studentId: userId,
        quizId: quiz._id,
        courseId: course._id,
        lessonId: quiz.lessonId,
        status: 'in_progress',
        startedAt: new Date(),
        timeLimit: quiz.timeLimit || null,
        submittedAnswers: [],
      });

      res.status(201).json({
        success: true,
        message: 'Quiz attempt started successfully',
        attempt: {
          attemptId: newAttempt.attemptId,
          quizId: quiz._id,
          startedAt: newAttempt.startedAt,
          timeLimit: quiz.timeLimit,
          maxAttempts,
          attemptsUsed: completedCount,
          attemptsRemaining: maxAttempts - completedCount,
        },
      });
    } catch (error) {
      console.error('Error starting quiz attempt:', error);
      res.status(500).json({ success: false, message: 'Internal server error starting attempt' });
    }
  },

  // SUBMIT QUIZ ATTEMPT (Authenticated Student, Backend Scoring & Atomic Lock)
  submitAttempt: async (req, res) => {
    let attempt = null;
    try {
      const { id } = req.params;
      const userId = req.user ? req.user._id : null;
      const { attemptId, answers } = req.body;

      if (!userId) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }

      if (!attemptId) {
        return res.status(400).json({ success: false, message: 'Attempt ID is required.' });
      }

      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ success: false, message: 'Quiz not found' });
      }

      attempt = await QuizAttempt.findOne({ attemptId });
      if (!attempt) {
        return res.status(404).json({ success: false, message: 'Quiz attempt record not found.' });
      }

      // Verify student ownership
      if (attempt.studentId.toString() !== userId.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Unauthorized attempt submission. Attempt does not belong to you.',
        });
      }

      // Verify quiz match
      if (attempt.quizId.toString() !== quiz._id.toString()) {
        return res.status(400).json({ success: false, message: 'Attempt does not correspond to this quiz.' });
      }

      // Atomically transition from in_progress to submitting
      const lockedAttempt = await QuizAttempt.findOneAndUpdate(
        { _id: attempt._id, status: 'in_progress' },
        { status: 'submitting' },
        { new: true }
      );

      if (!lockedAttempt) {
        return res.status(400).json({
          success: false,
          message: 'This attempt has already been submitted or is no longer active.',
        });
      }

      // Time limit validation
      if (lockedAttempt.timeLimit && lockedAttempt.timeLimit > 0) {
        const elapsedMinutes = (Date.now() - new Date(lockedAttempt.startedAt).getTime()) / (1000 * 60);
        const gracePeriodMinutes = 1;
        if (elapsedMinutes > lockedAttempt.timeLimit + gracePeriodMinutes) {
          lockedAttempt.status = 'expired';
          await lockedAttempt.save();
          return res.status(400).json({
            success: false,
            message: 'Time limit exceeded. This attempt has expired.',
          });
        }
      }

      // Normalize and validate submitted answers
      const answersMap = new Map();
      if (Array.isArray(answers)) {
        for (const item of answers) {
          if (typeof item.questionIndex !== 'number' && typeof item.questionId === 'undefined') {
            lockedAttempt.status = 'in_progress';
            await lockedAttempt.save();
            return res.status(400).json({ success: false, message: 'Invalid question ID or index format.' });
          }
          const qIdx = typeof item.questionIndex === 'number' ? item.questionIndex : Number(item.questionId);
          answersMap.set(qIdx, item.selectedOption);
        }
      } else if (typeof answers === 'object' && answers !== null) {
        for (const [key, val] of Object.entries(answers)) {
          const qIdx = Number(key);
          if (isNaN(qIdx)) {
            lockedAttempt.status = 'in_progress';
            await lockedAttempt.save();
            return res.status(400).json({ success: false, message: 'Invalid question index format.' });
          }
          answersMap.set(qIdx, val);
        }
      } else {
        lockedAttempt.status = 'in_progress';
        await lockedAttempt.save();
        return res.status(400).json({ success: false, message: 'Answers must be provided as an array or map.' });
      }

      // Evaluate answers server-side
      let correctCount = 0;
      const totalQuestions = quiz.questions.length;
      const processedAnswers = [];

      for (let idx = 0; idx < totalQuestions; idx++) {
        const question = quiz.questions[idx];
        const selected = answersMap.get(idx);

        if (selected !== undefined && selected !== null) {
          if (
            typeof selected !== 'number' ||
            !Number.isInteger(selected) ||
            selected < 0 ||
            selected >= question.options.length
          ) {
            lockedAttempt.status = 'in_progress';
            await lockedAttempt.save();
            return res.status(400).json({
              success: false,
              message: `Invalid answer index for question ${idx + 1}.`,
            });
          }

          const isCorrect = selected === question.correctAnswerIndex;
          if (isCorrect) correctCount++;
          processedAnswers.push({
            questionIndex: idx,
            selectedOption: selected,
            isCorrect,
          });
        } else {
          processedAnswers.push({
            questionIndex: idx,
            selectedOption: -1,
            isCorrect: false,
          });
        }
      }

      // Authoritative score computation
      const score = correctCount;
      const maximumScore = totalQuestions;
      const percentage = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
      const passingThreshold = quiz.passingScore || 70;
      const passed = percentage >= passingThreshold;

      lockedAttempt.score = score;
      lockedAttempt.maximumScore = maximumScore;
      lockedAttempt.percentage = percentage;
      lockedAttempt.passed = passed;
      lockedAttempt.status = 'completed';
      lockedAttempt.submittedAt = new Date();
      lockedAttempt.submittedAnswers = processedAnswers;
      await lockedAttempt.save();

      // If passed, mark lesson progress
      if (passed && lockedAttempt.lessonId) {
        try {
          await LessonProgress.findOneAndUpdate(
            {
              userId,
              courseId: lockedAttempt.courseId,
              lessonId: lockedAttempt.lessonId,
            },
            {
              completed: true,
              completedAt: new Date(),
            },
            { upsert: true }
          );
        } catch (err) {
          console.error('Error updating lesson progress on quiz pass:', err);
        }
      }

      const maxAttempts = quiz.maxAttempts || 3;
      const totalCompleted = await QuizAttempt.countDocuments({
        studentId: userId,
        quizId: quiz._id,
        status: 'completed',
      });

      res.status(200).json({
        success: true,
        message: passed ? 'Congratulations, you passed the quiz!' : 'Quiz completed. Keep practicing!',
        results: {
          attemptId: lockedAttempt.attemptId,
          score,
          maximumScore,
          percentage,
          passed,
          passingThreshold,
          submittedAt: lockedAttempt.submittedAt,
          attemptsUsed: totalCompleted,
          attemptsRemaining: Math.max(0, maxAttempts - totalCompleted),
        },
      });
    } catch (error) {
      console.error('Error submitting quiz attempt:', error);
      // Safe recovery: If an unexpected error occurred during grading or saving
      // while the attempt was in 'submitting' status, roll it back to 'in_progress'
      // so the student is not permanently locked out.
      // Protect finalized attempts: Only roll back if status is strictly 'submitting'.
      if (attempt && attempt._id) {
        try {
          await QuizAttempt.findOneAndUpdate(
            { _id: attempt._id, status: 'submitting' },
            { status: 'in_progress' }
          );
        } catch (rollbackErr) {
          console.error('Error rolling back attempt status:', rollbackErr);
        }
      }
      res.status(500).json({ success: false, message: 'Internal server error during quiz submission' });
    }
  },

  // GET ATTEMPTS HISTORY FOR QUIZ (Authenticated Student or Instructor/Admin)
  getAttempts: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user ? req.user._id : null;

      if (!userId) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }

      const quiz = await Quiz.findById(id);
      if (!quiz) {
        return res.status(404).json({ success: false, message: 'Quiz not found' });
      }

      let targetStudentId = userId;
      if ((req.user.role === 'admin' || req.user.role === 'instructor') && req.query.studentId) {
        targetStudentId = req.query.studentId;
      }

      const attempts = await QuizAttempt.find({
        quizId: quiz._id,
        studentId: targetStudentId,
      }).sort({ createdAt: -1 });

      res.status(200).json({
        success: true,
        attempts: attempts.map((att) => ({
          attemptId: att.attemptId,
          score: att.score,
          maximumScore: att.maximumScore,
          percentage: att.percentage,
          passed: att.passed,
          status: att.status,
          startedAt: att.startedAt,
          submittedAt: att.submittedAt,
        })),
      });
    } catch (error) {
      console.error('Error retrieving quiz attempts:', error);
      res.status(500).json({ success: false, message: 'Failed to retrieve quiz attempts' });
    }
  },
};

module.exports = QuizController;
