/**
 * In-memory sliding-window rate limiter middleware.
 * Zero-dependency, thread-safe for single node process.
 */
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 10, message = 'Too many requests. Please try again later.' }) => {
  const ipHits = new Map();

  // Periodic cleanup of expired entries every 5 minutes
  const interval = setInterval(() => {
    const now = Date.now();
    for (const [ip, record] of ipHits.entries()) {
      if (now > record.resetTime) {
        ipHits.delete(ip);
      }
    }
  }, 5 * 60 * 1000);
  interval.unref();

  return (req, res, next) => {
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();

    let record = ipHits.get(clientIp);
    if (!record || now > record.resetTime) {
      record = { count: 1, resetTime: now + windowMs };
      ipHits.set(clientIp, record);
      return next();
    }

    record.count++;
    if (record.count > max) {
      const retryAfterSecs = Math.ceil((record.resetTime - now) / 1000);
      res.setHeader('Retry-After', retryAfterSecs);
      return res.status(429).json({
        success: false,
        msg: message,
        retryAfter: retryAfterSecs,
      });
    }

    next();
  };
};

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

const passwordResetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  message: 'Too many password reset requests. Please try again in 15 minutes.',
});

module.exports = {
  createRateLimiter,
  authLimiter,
  passwordResetLimiter,
};
