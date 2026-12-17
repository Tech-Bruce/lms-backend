const express = require("express");
const router = express.Router();
const MissionController = require("../controllers/missionController");
const { protect, restrictTo } = require("../middleware/protect");

// Admin Routes (Placed before /:id to prevent route shadowing)
router.get("/admin/all", protect, restrictTo("admin"), MissionController.getAllMissionsAdmin);
router.post("/", protect, restrictTo("admin"), MissionController.createMission);
router.post("/seed", protect, restrictTo("admin"), MissionController.seedMissions);

// Public / Student Routes
router.get("/", MissionController.getAllPublishedMissions);
router.get("/progress", protect, MissionController.getUserMissionsProgress);

// Parameterized Mission Routes
router.get("/:id", MissionController.getMissionById);
router.post("/:id/submit-task", protect, MissionController.submitMissionTask);
router.put("/:id", protect, restrictTo("admin"), MissionController.updateMission);
router.delete("/:id", protect, restrictTo("admin"), MissionController.deleteMission);

module.exports = router;
