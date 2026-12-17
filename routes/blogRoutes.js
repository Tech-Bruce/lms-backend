const express = require("express");
const {
  createBlog,
  getBlogs,
  updateBlog,
  deleteBlog
} = require("../controllers/blogController");
const { protect, restrictTo } = require("../middleware/protect");
const dynamicUpload = require("../config/dynamicUpload");

const router = express.Router();

// Secure uploader for blog media (images, PDFs, MP4/WebM videos up to 25MB)
const blogUpload = dynamicUpload("blogs");

// Public blog reading route
router.get("/", getBlogs);

// Admin-only blog management routes
router.post("/", protect, restrictTo("admin"), blogUpload.single("file"), createBlog);
router.put("/:id", protect, restrictTo("admin"), blogUpload.single("file"), updateBlog);
router.delete("/:id", protect, restrictTo("admin"), deleteBlog);

module.exports = router;
