const nodemailer = require('nodemailer');
const fs = require('fs').promises;
const path = require('path');

// Strict RFC 5322 compliant email regex
const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/**
 * Validates an email address against strict format and checks for header injection
 * @param {string} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  // Check for CR or LF injection
  if (/[\r\n]/.test(trimmed)) return false;
  return EMAIL_REGEX.test(trimmed);
}

/**
 * Validates and sanitizes email subject line to prevent header injection
 * @param {string} subject
 * @returns {string} sanitized subject
 * @throws {Error} if header injection is detected
 */
function sanitizeSubject(subject) {
  if (typeof subject !== 'string') {
    throw new Error('Email subject must be a string.');
  }
  // If CR or LF is present, reject the injection attempt
  if (/[\r\n]/.test(subject)) {
    throw new Error('Email header injection detected: Carriage return or newline characters are prohibited in subject lines.');
  }
  return subject.trim();
}

/**
 * Sends an email using Nodemailer with strict header injection and recipient checks
 * @param {Object} options
 * @param {string} options.to - Recipient email address
 * @param {string} options.subject - Email subject
 * @param {string} [options.text] - Plain text body
 * @param {string} [options.html] - HTML body
 * @returns {Promise<Object>}
 */
async function sendEmail({ to, subject, text, html }) {
  // 1. Recipient validation
  if (!to || !isValidEmail(to)) {
    throw new Error(`Invalid or malformed recipient email address: "${to}".`);
  }

  // 2. Header injection protection on subject
  const safeSubject = sanitizeSubject(subject);

  // 3. Prepare transport with environment credentials
  const emailUser = process.env.EMAIL_USER;
  const emailPass = (process.env.EMAIL_APP_PASS || '').replace(/"/g, '');

  if (!emailUser || !emailPass) {
    console.warn('⚠️ SMTP credentials not fully configured in environment (EMAIL_USER / EMAIL_APP_PASS).');
    return { mock: true, recipient: to, subject: safeSubject };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST || 'smtp.gmail.com',
    port: Number(process.env.EMAIL_PORT) || 587,
    secure: Number(process.env.EMAIL_PORT) === 465,
    auth: {
      user: emailUser,
      pass: emailPass,
    },
  });

  const safeFrom = `"Cyber Security Brigade" <${emailUser}>`;

  const mailOptions = {
    from: safeFrom,
    to: to.trim().toLowerCase(),
    subject: safeSubject,
    text: text || '',
    html: html || '',
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    // Sanitize log output: never print passwords or auth tokens
    console.error('❌ Failed to dispatch email safely:', error.message);
    throw new Error('Email delivery failed due to transport error.');
  }
}

/**
 * Safely loads and interpolates HTML email templates
 * @param {Object} data - Key-value replacements
 * @param {string} filename - Template name without extension
 */
async function generateEmailHtml(data, filename) {
  // Prevent directory traversal on template name
  const safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9_-]/g, '');
  const templatePath = path.join(__dirname, '..', 'assets', `${safeFilename}.html`);

  let template = await fs.readFile(templatePath, 'utf8');

  for (const [key, value] of Object.entries(data)) {
    // Sanitize key name to prevent regex injection
    const safeKey = key.replace(/[^a-zA-Z0-9_]/g, '');
    template = template.replace(new RegExp(`{{${safeKey}}}`, 'g'), value || '');
  }

  return template;
}

module.exports = {
  sendEmail,
  isValidEmail,
  sanitizeSubject,
  generateEmailHtml,
};
