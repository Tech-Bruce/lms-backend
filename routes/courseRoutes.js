const express = require('express');
const router = express.Router();

const {
  createCourse,
  getAllCourses,
  getCourseById,
  updateCourse,
  deleteCourse,
  getAllCoursesForNav,
  getCourseLearningById
} = require('../controllers/courseController');
const dynamicUpload = require('../config/dynamicUpload');
const upload = dynamicUpload('course');
const { protect, restrictTo } = require('../middleware/protect');

// Public catalog routes
router.get('/', getAllCourses); // GET /api/v1/courses
router.get('/nav', getAllCoursesForNav); // GET /api/v1/courses/nav
router.get('/:courseId', getCourseById); // GET /api/v1/courses/:id

// Protected student learning route
router.get('/learning/:courseId', protect, getCourseLearningById);

// Admin-only management routes
router.post('/', protect, restrictTo('admin'), upload.single('thumbnail'), createCourse);
router.put('/:id', protect, restrictTo('admin'), upload.single('thumbnail'), updateCourse);
router.delete('/:id', protect, restrictTo('admin'), deleteCourse);

module.exports = router;
