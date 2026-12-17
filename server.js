const express = require("express");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const path = require("path");
const crypto = require("crypto");
const progressRoutes = require("./routes/progressRoutes");

dotenv.config();
const app = express();

// Security: Disable express fingerprint
app.disable("x-powered-by");

// Security Headers & Request Correlation ID Middleware
app.use((req, res, next) => {
  const correlationId = req.headers["x-request-id"] || crypto.randomUUID();
  req.correlationId = correlationId;
  res.setHeader("X-Request-Id", correlationId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// Configurable CORS Middleware
const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",").map((s) => s.trim())
  : ["http://localhost:5173", "https://lms-frontend-mu-two.vercel.app"];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server webhooks)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS policy violation: Origin not allowed"), false);
    },
    credentials: true,
  })
);
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(cookieParser());

// Static folder for uploads
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Health Check Endpoints (Monitoring & Orchestration)
const getHealthStatus = (req, res) => {
  const isDbConnected = mongoose.connection.readyState === 1;
  const statusCode = isDbConnected ? 200 : 503;
  res.status(statusCode).json({
    status: isDbConnected ? "healthy" : "degraded",
    database: isDbConnected ? "connected" : "disconnected",
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
  });
};

app.get("/health", getHealthStatus);
app.get("/api/v1/health", getHealthStatus);

// Default Route
app.get("/", (req, res) => {
  res.send("Welcome to Gessdemn LMS API");
});

// API Routes
app.use("/api/v1/blogs", require("./routes/blogRoutes"));
app.use("/api/v1/lessons", require("./routes/LessionRoutes"));
app.use("/api/v1/modules", require("./routes/moduleRoutes"));
app.use("/api/v1/quizzes", require("./routes/quizRoutes"));
app.use("/api/v1/courses", require("./routes/courseRoutes"));
app.use("/api/v1/admin", require("./routes/adminRoutes"));
app.use("/api/v1/auth", require("./routes/authRoutes"));
app.use("/api/v1/users", require("./routes/userRoutes"));
app.use("/api/v1/instructors", require("./routes/instructorRoutes"));
app.use("/api/v1/students", require("./routes/studentRoute"));
app.use("/api/v1/mentorship", require("./routes/slotRoutes"));
app.use("/api/v1/progress", progressRoutes);
app.use("/api/v1/curriculum", require("./routes/taskCurriculumRoutes"));
app.use("/api/v1/certifications", require("./routes/certificationRoutes"));
app.use("/api/v1/missions", require("./routes/missionRoutes"));

// Centralized error handling middleware
const errorHandler = require("./middleware/errorHandler");
app.use(errorHandler);

// Database Connection & Server Initialization
const DB = (process.env.DATABASE || "").replace(
  "<PASSWORD>",
  process.env.DATABASE_PASSWORD || ""
);

const PORT = process.env.PORT || 8000;

let server;

if (require.main === module) {
  mongoose
    .connect(DB)
    .then(() => {
      console.log("✅ MongoDB Connected");
      server = app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
    })
    .catch((err) => console.error("DB connection error:", err));
}

// Graceful Shutdown
const shutdown = async (signal) => {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  try {
    if (server) {
      server.close(() => {
        console.log("HTTP server closed.");
      });
    }
    await mongoose.connection.close(false);
    console.log("MongoDB connection closed.");
    process.exit(0);
  } catch (err) {
    console.error("Error during graceful shutdown:", err);
    process.exit(1);
  }
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

module.exports = app;

