const { createSecureUploader } = require('./uploadManager');

// Default general-purpose secure uploader (images, max 5MB)
const upload = createSecureUploader('default', 'image');

module.exports = upload;
