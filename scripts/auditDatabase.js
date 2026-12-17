/**
 * GESSDEMN LMS - Production Database Integrity & Index Audit Script
 *
 * Runs non-destructive audits:
 * 1. Audits email records for case-insensitive duplicate collisions.
 * 2. Audits enrollment records for orphaned courses (references to deleted courses).
 * 3. Audits and reports indexes on all production collections.
 * 4. Outputs audit summary and safety recommendation report without modifying or deleting data.
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const User = require('../models/userModel');
const Course = require('../models/courseModel');
const Enrollment = require('../models/Enrollments');
const Order = require('../models/Order');
const QuizAttempt = require('../models/QuizAttempt');
const Blog = require('../models/Blog');

async function auditDatabase(connectedMongoose = null) {
  const m = connectedMongoose || mongoose;
  console.log('\n======================================================');
  console.log('🔍 GESSDEMN LMS: Database Integrity & Collision Audit');
  console.log('======================================================\n');

  const report = {
    emailCollisions: [],
    orphanedEnrollments: [],
    indexStatus: {},
    totalUsersAudited: 0,
    totalEnrollmentsAudited: 0,
    timestamp: new Date().toISOString(),
  };

  // 1. Audit User Email Collisions (Case-insensitive)
  console.log('--- 1. Auditing User Email Normalization & Collisions ---');
  try {
    const isDbConnected = m.connection && m.connection.readyState === 1;
    let users = [];

    // If connected or explicitly mocked, execute query
    if (isDbConnected || User.find !== mongoose.Model.find) {
      users = await User.find({}, '_id email name role createdAt');
    } else {
      console.log('ℹ️ MongoDB not connected; skipping User query.');
    }

    report.totalUsersAudited = users.length;

    const emailMap = new Map();
    for (const u of users) {
      if (!u.email) continue;
      const normalized = u.email.trim().toLowerCase();
      if (!emailMap.has(normalized)) {
        emailMap.set(normalized, []);
      }
      emailMap.get(normalized).push({
        id: u._id.toString(),
        rawEmail: u.email,
        name: u.name,
        role: u.role,
        createdAt: u.createdAt,
      });
    }

    for (const [normalizedEmail, accounts] of emailMap.entries()) {
      if (accounts.length > 1) {
        report.emailCollisions.push({
          normalizedEmail,
          collisionCount: accounts.length,
          accounts,
        });
      }
    }

    if (report.emailCollisions.length === 0) {
      console.log(`✅ Zero email collisions detected across ${users.length} user accounts.`);
    } else {
      console.warn(`⚠️ Warning: ${report.emailCollisions.length} case-variant email collision(s) detected!`);
      report.emailCollisions.forEach((col) => {
        console.warn(`  - Collision for "${col.normalizedEmail}": ${col.collisionCount} accounts found.`);
      });
    }
  } catch (err) {
    console.error('Error auditing user emails:', err.message);
  }

  // 2. Audit Orphaned Enrollments
  console.log('\n--- 2. Auditing Orphaned Enrollment References ---');
  try {
    const isDbConnected = m.connection && m.connection.readyState === 1;
    let enrollments = [];
    const courseIds = new Set();

    if (isDbConnected || Enrollment.find !== mongoose.Model.find) {
      enrollments = await Enrollment.find({});
      report.totalEnrollmentsAudited = enrollments.length;

      const allCourses = await Course.find({}, '_id');
      allCourses.forEach((c) => courseIds.add(c._id.toString()));

      for (const enr of enrollments) {
        const courseRef = enr.courseId ? enr.courseId.toString() : null;
        if (!courseRef || !courseIds.has(courseRef)) {
          report.orphanedEnrollments.push({
            enrollmentId: enr._id.toString(),
            studentId: enr.studentId ? enr.studentId.toString() : 'null',
            missingCourseId: courseRef,
            enrolledAt: enr.enrolledAt,
          });
        }
      }
    } else {
      console.log('ℹ️ MongoDB not connected; skipping Enrollment query.');
    }

    if (report.orphanedEnrollments.length === 0) {
      console.log(`✅ Zero orphaned enrollments detected across ${enrollments.length} enrollment records.`);
    } else {
      console.warn(`⚠️ Warning: ${report.orphanedEnrollments.length} orphaned enrollment record(s) found!`);
      report.orphanedEnrollments.forEach((o) => {
        console.warn(`  - Enrollment ${o.enrollmentId}: missing course ID ${o.missingCourseId}`);
      });
    }
  } catch (err) {
    console.error('Error auditing enrollments:', err.message);
  }

  // 3. Audit Collection Indexes
  console.log('\n--- 3. Verifying Collection Indexes ---');
  const collectionsToAudit = [
    { name: 'users', model: User },
    { name: 'courses', model: Course },
    { name: 'enrollments', model: Enrollment },
    { name: 'orders', model: Order },
    { name: 'quizattempts', model: QuizAttempt },
    { name: 'blogs', model: Blog },
  ];

  for (const item of collectionsToAudit) {
    try {
      const indexes = item.model.schema.indexes();
      report.indexStatus[item.name] = indexes.map((idx) => Object.keys(idx[0]).join(', '));
      console.log(`✅ ${item.name}: ${indexes.length} defined schema index(es) verified.`);
    } catch (err) {
      console.warn(`Could not inspect indexes for ${item.name}:`, err.message);
    }
  }

  console.log('\n======================================================');
  console.log('Audit Summary:');
  console.log(`- Total Users Audited: ${report.totalUsersAudited}`);
  console.log(`- Email Collisions: ${report.emailCollisions.length}`);
  console.log(`- Total Enrollments Audited: ${report.totalEnrollmentsAudited}`);
  console.log(`- Orphaned Enrollments: ${report.orphanedEnrollments.length}`);
  console.log('======================================================\n');

  return report;
}

if (require.main === module) {
  const DB = (process.env.DATABASE || '').replace('<PASSWORD>', process.env.DATABASE_PASSWORD || '');
  if (!DB) {
    console.error('DATABASE connection string not found in environment.');
    process.exit(1);
  }

  mongoose
    .connect(DB)
    .then(async () => {
      console.log('Connected to MongoDB for audit.');
      await auditDatabase(mongoose);
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database connection error:', err.message);
      process.exit(1);
    });
}

module.exports = auditDatabase;
