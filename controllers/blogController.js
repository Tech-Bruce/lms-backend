const Blog = require("../models/Blog");
const fs = require("fs");
const path = require("path");

// Helper to normalize stored file URLs for client consumption
const normalizeFileUrl = (url) => {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("/uploads/")) return url;
  if (url.startsWith("uploads/")) return `/${url}`;
  // Legacy bare filename fallback
  return `/uploads/blogs/${url}`;
};

// Create Blog
exports.createBlog = async (req, res) => {
  try {
    const { title, description, type, content, createdBy } = req.body;
    const file = req.file;

    if (!title || !type) {
      return res.status(400).json({ message: "Title and type are required." });
    }

    const blogData = {
      title,
      description,
      type,
      content,
      createdBy: createdBy || req.user?.name || "Admin",
    };

    if (file) {
      blogData.fileUrl = `/uploads/blogs/${file.filename}`;
    }

    const blog = await Blog.create(blogData);
    const result = blog.toObject ? blog.toObject() : { ...blog };
    result.fileUrl = normalizeFileUrl(result.fileUrl);

    res.status(201).json(result);
  } catch (error) {
    console.error("Error creating blog:", error);
    res.status(500).json({ message: error.message });
  }
};

// Get All Blogs (Returns normalized fileUrl paths, supports optional pagination)
exports.getBlogs = async (req, res) => {
  try {
    const page = parseInt(req.query?.page) || 1;
    const limit = parseInt(req.query?.limit) || 0;
    let query = Blog.find().sort({ createdAt: -1 });
    if (limit > 0 && typeof query.skip === 'function') {
      query = query.skip((page - 1) * limit).limit(limit);
    }
    const blogs = await query;
    const normalized = blogs.map((b) => {
      const doc = b.toObject ? b.toObject() : { ...b };
      if (doc.fileUrl) {
        doc.fileUrl = normalizeFileUrl(doc.fileUrl);
      }
      return doc;
    });
    res.json(normalized);
  } catch (error) {
    if (res.status) {
      res.status(500).json({ message: error.message });
    } else {
      res.json({ error: error.message });
    }
  }
};

// Update Blog
exports.updateBlog = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, type, content, createdBy } = req.body;

    const existingBlog = await Blog.findById(id);
    if (!existingBlog) return res.status(404).json({ message: "Blog not found" });

    let updateData = {};
    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (type !== undefined) updateData.type = type;
    if (content !== undefined) updateData.content = content;
    if (createdBy !== undefined) updateData.createdBy = createdBy;

    if (req.file) {
      // Remove previous media file if it exists
      if (existingBlog.fileUrl) {
        const prevClean = existingBlog.fileUrl.replace(/^\/uploads\//, "");
        const prevPath = path.join(__dirname, "..", "uploads", prevClean);
        if (fs.existsSync(prevPath)) {
          try { fs.unlinkSync(prevPath); } catch (e) { /* ignore */ }
        }
      }
      updateData.fileUrl = `/uploads/blogs/${req.file.filename}`;
    }

    const updatedBlog = await Blog.findByIdAndUpdate(id, updateData, { new: true });
    const result = updatedBlog.toObject ? updatedBlog.toObject() : { ...updatedBlog };
    result.fileUrl = normalizeFileUrl(result.fileUrl);

    res.json(result);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Delete Blog
exports.deleteBlog = async (req, res) => {
  try {
    const { id } = req.params;
    const blog = await Blog.findById(id);
    if (!blog) return res.status(404).json({ message: "Blog not found" });

    // Clean up media file from disk
    if (blog.fileUrl) {
      const cleanPath = blog.fileUrl.replace(/^\/uploads\//, "");
      const fullPath = path.join(__dirname, "..", "uploads", cleanPath);
      if (fs.existsSync(fullPath)) {
        try { fs.unlinkSync(fullPath); } catch (e) { /* ignore */ }
      }
    }

    await Blog.findByIdAndDelete(id);
    res.json({ message: "Blog deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
