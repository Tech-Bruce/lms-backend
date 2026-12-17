const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Root uploads directory
const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');

// Ensure root upload directory exists
if (!fs.existsSync(UPLOADS_ROOT)) {
  fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
}

// Explicit allowed extensions and MIME types per category
const UPLOAD_POLICIES = {
  image: {
    allowedExtensions: new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']),
    allowedMimeTypes: new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
    ]),
    maxFileSize: 5 * 1024 * 1024, // 5MB
  },
  document: {
    allowedExtensions: new Set(['.pdf']),
    allowedMimeTypes: new Set(['application/pdf']),
    maxFileSize: 20 * 1024 * 1024, // 20MB
  },
  blog: {
    allowedExtensions: new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf', '.mp4', '.webm']),
    allowedMimeTypes: new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
      'video/mp4',
      'video/webm',
    ]),
    maxFileSize: 25 * 1024 * 1024, // 25MB
  },
};

/**
 * Creates a secure Multer uploader for a designated subfolder and policy
 * @param {string} subfolder - Safe subfolder name ('course', 'instructors', 'lessons', 'blogs', 'profiles')
 * @param {'image'|'document'|'blog'} policyType - Security policy type
 */
const createSecureUploader = (subfolder = 'default', policyType = 'image') => {
  // Prevent path traversal by extracting only the clean basename
  const safeSubfolder = path.basename(subfolder).replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const destinationPath = path.join(UPLOADS_ROOT, safeSubfolder);

  if (!fs.existsSync(destinationPath)) {
    fs.mkdirSync(destinationPath, { recursive: true });
  }

  const policy = UPLOAD_POLICIES[policyType] || UPLOAD_POLICIES.image;

  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, destinationPath);
    },
    filename: (req, file, cb) => {
      // Never trust original filename; extract and sanitize extension only
      const rawExt = path.extname(file.originalname || '').toLowerCase();
      const cleanExt = rawExt.replace(/[^a-z0-9.]/g, '');

      // Cryptographically random unique filename to prevent overwrites, guessing, and directory traversal
      const randomHex = crypto.randomBytes(16).toString('hex');
      const safeFilename = `${safeSubfolder}-${randomHex}${cleanExt}`;
      cb(null, safeFilename);
    },
  });

  const fileFilter = (req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();

    // Check extension
    if (!policy.allowedExtensions.has(rawExt)) {
      return cb(
        new Error(
          `Unsupported file extension "${rawExt}". Allowed: ${Array.from(policy.allowedExtensions).join(', ')}`
        ),
        false
      );
    }

    // Check MIME type
    if (!policy.allowedMimeTypes.has(file.mimetype)) {
      return cb(
        new Error(
          `Invalid MIME type "${file.mimetype}". Allowed: ${Array.from(policy.allowedMimeTypes).join(', ')}`
        ),
        false
      );
    }

    cb(null, true);
  };

  return multer({
    storage,
    limits: {
      fileSize: policy.maxFileSize,
      files: 1, // Only 1 file per upload request unless explicitly configured
    },
    fileFilter,
  });
};

module.exports = {
  createSecureUploader,
  UPLOAD_POLICIES,
  UPLOADS_ROOT,
};
