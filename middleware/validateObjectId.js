const mongoose = require('mongoose');

/**
 * Validates that specified request parameters match MongoDB 24-char ObjectId format
 * @param {string|string[]} paramNames - Param name(s) to validate (e.g. 'id', 'courseId')
 */
const validateObjectId = (paramNames = ['id']) => {
  const params = Array.isArray(paramNames) ? paramNames : [paramNames];
  return (req, res, next) => {
    for (const param of params) {
      const val = req.params ? req.params[param] : null;
      if (val && !mongoose.Types.ObjectId.isValid(val)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid ID format',
          message: `The parameter "${param}" must be a valid 24-character hexadecimal ObjectId.`,
        });
      }
    }
    next();
  };
};

module.exports = validateObjectId;
