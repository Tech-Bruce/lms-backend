const express = require('express');
const router = express.Router();
const QuizController = require('../controllers/QuizController');
const { protect, restrictTo } = require('../middleware/protect');

// Quiz Reading Routes (Protected: Sanitizes answers for students, preserves for instructors)
router.get('/:lessonId', protect, QuizController.getQuizzesByLesson);
router.get('/quiz/:id', protect, QuizController.getQuizById);

// Quiz Attempt & Submission Workflow (Protected: Student authorization & server evaluation)
router.post('/quiz/:id/start', protect, QuizController.startAttempt);
router.post('/quiz/:id/submit', protect, QuizController.submitAttempt);
router.get('/quiz/:id/attempts', protect, QuizController.getAttempts);

// Admin & Instructor Quiz Mutation Routes (Protected: Role and assignment checks)
router.post('/', protect, restrictTo('admin', 'instructor'), QuizController.createQuiz);
router.put('/quiz/:id', protect, restrictTo('admin', 'instructor'), QuizController.updateQuiz);
router.delete('/quiz/:id', protect, restrictTo('admin', 'instructor'), QuizController.deleteQuiz);

module.exports = router;
