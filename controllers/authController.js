const User = require("../models/userModel");
const jwt = require("jsonwebtoken");
const sendToken = require("../utils/sendToken");
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { sendEmail, isValidEmail } = require("../service/EmailHandler");

// Register
exports.register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ msg: "Please provide name, email, and password." });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ msg: "Please provide a valid email address." });
    }

    if (password.length < 6) {
      return res.status(400).json({ msg: "Password must be at least 6 characters long." });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check if user already exists
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) return res.status(400).json({ msg: "Email already exists" });

    // Hash the password manually
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user with hashed password (default role: student)
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
    });

    // Send JWT token
    sendToken(user, res);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

exports.login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ msg: "Please provide email and password." });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const user = await User.findOne({ email: normalizedEmail }).select('+password');

  if (!user) {
    return res.status(401).json({ msg: 'Invalid credentials' });
  }
  if (!user.isActive) {
    return res.status(403).json({ msg: 'Account is inactive. Please contact support.' });
  }
  const isMatch = await user.correctPassword(password);
  if (!isMatch) {
    return res.status(401).json({ msg: 'Invalid credentials' });
  }

  sendToken(user, res);
};

// Forgot Password - Send 6-digit OTP to Email
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ msg: "Please provide a valid email address." });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ msg: "No account found with this email address." });
    }

    // Generate 6-digit OTP code
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    // Expiration: 15 minutes from now
    const expires = new Date(Date.now() + 15 * 60 * 1000);

    user.resetPasswordOtp = otp;
    user.resetPasswordExpires = expires;
    await user.save();

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; background-color: #030712; color: #f8fafc; padding: 30px; border-radius: 12px; max-width: 500px; margin: 0 auto; border: 1px solid rgba(6,182,212,0.3);">
          <div style="text-align: center; margin-bottom: 20px;">
            <h1 style="color: #22d3ee; margin: 0; font-size: 24px;">Cyber Security Brigade</h1>
            <p style="color: #94a3b8; font-size: 13px; margin-top: 4px;">Password Reset Request</p>
          </div>
          <p style="color: #cbd5e1; font-size: 14px;">Hello <strong>${user.name || 'Analyst'}</strong>,</p>
          <p style="color: #94a3b8; font-size: 13px; line-height: 1.5;">We received a request to reset your password. Use the verification code below to authorize the credential change:</p>
          <div style="text-align: center; margin: 25px 0;">
            <span style="display: inline-block; background-color: rgba(6,182,212,0.15); border: 1px solid #22d3ee; color: #22d3ee; font-size: 32px; font-weight: bold; letter-spacing: 8px; padding: 12px 24px; border-radius: 8px;">
              ${otp}
            </span>
          </div>
          <p style="color: #94a3b8; font-size: 12px; text-align: center;">This code will expire in <strong>15 minutes</strong>.</p>
          <p style="color: #64748b; font-size: 11px; margin-top: 25px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 15px;">If you did not initiate this request, please disregard this email. Your account remains secured.</p>
        </div>
    `;

    try {
      await sendEmail({
        to: user.email,
        subject: "Your Password Reset Code - Cyber Security Brigade",
        html: htmlContent,
      });
    } catch (mailErr) {
      console.error(`⚠️ Email dispatch error:`, mailErr.message);
      return res.status(500).json({ msg: "Failed to dispatch verification email. Please try again later." });
    }

    res.status(200).json({ msg: "Verification code sent to your email address!" });
  } catch (err) {
    console.error("Forgot password error:", err);
    res.status(500).json({ msg: "Failed to process password reset request." });
  }
};

// Reset Password - Verify OTP & Set New Password
exports.resetPassword = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ msg: "Please provide email, verification code, and new password." });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ msg: "Password must be at least 6 characters long." });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).select('+resetPasswordOtp +resetPasswordExpires');
    if (!user) {
      return res.status(404).json({ msg: "User account not found." });
    }

    // Check OTP
    if (!user.resetPasswordOtp || user.resetPasswordOtp !== otp.trim()) {
      return res.status(400).json({ msg: "Invalid verification code. Please check your email." });
    }

    // Check expiration
    if (!user.resetPasswordExpires || user.resetPasswordExpires < new Date()) {
      return res.status(400).json({ msg: "Verification code has expired. Please request a new code." });
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    user.password = hashedPassword;
    user.resetPasswordOtp = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    res.status(200).json({ msg: "Password reset successfully! You can now log in." });
  } catch (err) {
    console.error("Reset password error:", err);
    res.status(500).json({ msg: "Internal server error while resetting password." });
  }
};

// Bootstrap / Setup Admin Account (Requires ADMIN_SETUP_KEY in environment)
exports.setupAdmin = async (req, res) => {
  try {
    const configuredKey = process.env.ADMIN_SETUP_KEY;
    if (!configuredKey || configuredKey.length < 16) {
      return res.status(403).json({
        msg: "Admin setup is disabled. Configure ADMIN_SETUP_KEY (16+ chars) in Backend .env to enable.",
      });
    }

    const { name, email, password, setupKey } = req.body;
    if (!name || !email || !password || !setupKey) {
      return res.status(400).json({ msg: "Name, email, password, and setup key are required." });
    }

    const keyBuffer = Buffer.from(configuredKey, "utf-8");
    const inputBuffer = Buffer.from(String(setupKey), "utf-8");
    const isKeyValid =
      keyBuffer.length === inputBuffer.length && crypto.timingSafeEqual(keyBuffer, inputBuffer);

    if (!isKeyValid) {
      return res.status(403).json({ msg: "Invalid setup key." });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ msg: "Please provide a valid email address." });
    }

    if (password.length < 6) {
      return res.status(400).json({ msg: "Password must be at least 6 characters long." });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(400).json({ msg: "An account with this email already exists." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const adminUser = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role: "admin",
    });

    sendToken(adminUser, res);
  } catch (err) {
    console.error("Admin setup error:", err);
    res.status(500).json({ msg: "Internal server error while creating admin account." });
  }
};
