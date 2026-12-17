const { createSecureUploader } = require('./uploadManager');

/**
 * Backward-compatible dynamicUpload wrapper using hardened security policies
 * @param {string} subfolder - Directory name inside uploads/
 */
const dynamicUpload = (subfolder = '') => {
  let policyType = 'image';
  if (subfolder === 'lessons') {
    policyType = 'document';
  } else if (subfolder === 'blogs' || subfolder === 'blog') {
    policyType = 'blog';
  }

  return createSecureUploader(subfolder, policyType);
};

module.exports = dynamicUpload;
