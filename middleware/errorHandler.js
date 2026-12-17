const multer = require('multer');

/**
 * Centralized production-grade error handler for Express
 * Sanitizes internal stack traces and secrets in production responses
 */
const errorHandler = (err, req, res, next) => {
  // 1. Mongoose CastError (e.g. Invalid ObjectId)
  if (err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      error: 'Invalid ID format',
      message: `Resource not found with formatted identifier "${err.value}".`,
    });
  }

  // 2. Mongoose ValidationError
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((val) => val.message);
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: messages.join(', '),
    });
  }

  // 3. MulterError
  if (err instanceof multer.MulterError) {
    let message = 'File upload error.';
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = 'File size exceeds configured limit (max 5MB for images, 25MB for media).';
    } else if (err.code === 'LIMIT_FILE_COUNT') {
      message = 'Too many files uploaded in a single request.';
    } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      message = `Unexpected upload field: "${err.field}".`;
    }
    return res.status(400).json({
      success: false,
      error: 'Upload Error',
      message,
    });
  }

  // 4. Custom Multer Filter Errors (e.g. Unsupported extension / MIME type)
  if (
    err.message &&
    (err.message.includes('Unsupported file extension') ||
      err.message.includes('Invalid MIME type') ||
      err.message.includes('Only images are allowed'))
  ) {
    return res.status(400).json({
      success: false,
      error: 'Invalid File Upload',
      message: err.message,
    });
  }

  // 5. JSON Parsing SyntaxError
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      success: false,
      error: 'Bad Request',
      message: 'Malformed JSON payload received.',
    });
  }

  // 6. Generic Internal Server Error
  console.error('Unhandled Server Error:', err.message);
  const isDev = process.env.NODE_ENV === 'development';
  res.status(err.status || 500).json({
    success: false,
    error: 'Server Error',
    message: isDev ? err.message : 'An unexpected server error occurred.',
    ...(isDev && { stack: err.stack }),
  });
};

module.exports = errorHandler;
