const express = require("express");
const multer = require("multer");
const path = require("path");
const {
  createProfile,
  updateProfile,
  getProfile,
  getAllInstructorProfiles,
} = require("../controllers/instructorProfile");
const { assignCourse, getInstructorCourses, getInstructorStudentsByCourseId } = require("../controllers/instructorController");

const router = express.Router();
const dynamicUpload = require('../config/dynamicUpload');
const upload = dynamicUpload('instructors');
const { protect, restrictTo } = require('../middleware/protect');

// Public Instructor Profile views
router.get("/all-profiles", getAllInstructorProfiles);
router.get("/profile/:userId", getProfile);

// Authenticated Instructor/Admin operations
router.post("/create-profile", protect, restrictTo('instructor', 'admin'), upload.single("profileImage"), createProfile);
router.post("/update-profile", protect, restrictTo('instructor', 'admin'), upload.single("profileImage"), updateProfile);
router.post("/enrollments-by-course-ids", protect, restrictTo('instructor', 'admin'), getInstructorStudentsByCourseId);
router.get("/get-courses/:id", protect, getInstructorCourses);

// Admin Only course assignment
router.post("/assign-course", protect, restrictTo('admin'), assignCourse);

module.exports = router;
