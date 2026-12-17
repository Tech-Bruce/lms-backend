const express = require("express");
const router = express.Router();
const LessonProgress = require("../models/LessonProgress");
const { protect } = require("../middleware/protect");

// @route   POST /api/progress/complete
// @desc    Mark a lesson as complete for a student
// @access  Private (student / admin)
router.post("/complete", protect, async (req, res) => {
  try {
    const { userId, courseId, lessonId } = req.body;
    const targetUserId = userId || req.user._id;

    // Prevent IDOR: students can only update their own progress
    if (req.user.role !== "admin" && targetUserId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: "Unauthorized to update another user's progress" });
    }

    if (!targetUserId || !courseId || !lessonId) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    let progress = await LessonProgress.findOne({ userId: targetUserId, courseId, lessonId });

    if (!progress) {
      progress = new LessonProgress({
        userId: targetUserId,
        courseId,
        lessonId,
        completed: true,
        completedAt: new Date(),
      });
    } else {
      progress.completed = true;
      progress.completedAt = new Date();
    }

    await progress.save();

    res.json({ success: true, progress });
  } catch (err) {
    console.error("Error marking lesson complete:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// @route   GET /api/progress/:userId/:courseId
// @desc    Get all completed lessons for a course
// @access  Private (student / instructor / admin)
router.get("/:userId/:courseId", protect, async (req, res) => {
  try {
    const { userId, courseId } = req.params;

    // Prevent IDOR: students can only view their own progress unless admin or instructor
    if (req.user.role !== "admin" && req.user.role !== "instructor" && userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: "Unauthorized to view another user's progress" });
    }

    const progress = await LessonProgress.find({
      userId,
      courseId,
      completed: true,
    }).select("lessonId");

    res.json({
      success: true,
      completedLessons: progress.map((p) => p.lessonId),
    });
  } catch (err) {
    console.error("Error fetching progress:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// (Optional) @route   POST /api/progress/unmark
// @desc    Unmark a lesson as complete
router.post("/unmark", protect, async (req, res) => {
  try {
    const { userId, courseId, lessonId } = req.body;
    const targetUserId = userId || req.user._id;

    if (req.user.role !== "admin" && targetUserId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: "Unauthorized to update another user's progress" });
    }

    if (!targetUserId || !courseId || !lessonId) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    const progress = await LessonProgress.findOne({ userId: targetUserId, courseId, lessonId });

    if (progress) {
      progress.completed = false;
      progress.completedAt = null;
      await progress.save();
    }

    res.json({ success: true, message: "Lesson unmarked" });
  } catch (err) {
    console.error("Error unmarking lesson:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
