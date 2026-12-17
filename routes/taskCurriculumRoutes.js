const express = require("express");
const router = express.Router();
const controller = require("../controllers/taskCurriculumController");
const { protect, restrictTo } = require("../middleware/protect");

// ==========================================
// SEED & FULL TREE ROUTES (Admin Only)
// ==========================================
router.post("/seed", protect, restrictTo("admin"), controller.seedReferenceData);
router.get("/full-tree", protect, restrictTo("admin"), controller.getFullCurriculumTree);
router.post("/bulk-upload", protect, restrictTo("admin"), controller.bulkUploadCourse);

// Destructive clear-all disabled in production, restricted to Admin in development
router.delete("/clear-all", protect, restrictTo("admin"), (req, res, next) => {
  if (process.env.NODE_ENV === "production") {
    return res.status(403).json({ msg: "Destructive operations are disabled in production environment." });
  }
  controller.clearAllCurriculum(req, res, next);
});

// ==========================================
// COURSE / MODULE ROUTES
// ==========================================
router.get("/courses", controller.getAllCourses);
router.get("/courses/:id", controller.getCourseById);
router.post("/courses", protect, restrictTo("admin"), controller.createCourse);
router.put("/courses/:id", protect, restrictTo("admin"), controller.updateCourse);
router.delete("/courses/:id", protect, restrictTo("admin"), controller.deleteCourse);

// ==========================================
// CHAPTER / ROOM ROUTES
// ==========================================
router.get("/chapters", controller.getChapters);
router.get("/chapters/:id", controller.getChapterById);
router.post("/chapters", protect, restrictTo("admin"), controller.createChapter);
router.put("/chapters/:id", protect, restrictTo("admin"), controller.updateChapter);
router.delete("/chapters/:id", protect, restrictTo("admin"), controller.deleteChapter);

// ==========================================
// TASK ROUTES
// ==========================================
router.get("/tasks", controller.getTasks);
router.get("/tasks/:id", controller.getTaskById);
router.post("/tasks", protect, restrictTo("admin"), controller.createTask);
router.put("/tasks/:id", protect, restrictTo("admin"), controller.updateTask);
router.delete("/tasks/:id", protect, restrictTo("admin"), controller.deleteTask);

module.exports = router;
