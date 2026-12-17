const User = require('../models/userModel');
const bcrypt = require('bcryptjs');

const UserController = {
  // CREATE (Admin Only)
  createUser: async (req, res) => {
    try {
      const { name, email, password, role, course } = req.body;

      if (!name || !email || !password) {
        return res.status(400).json({ msg: 'Name, email, and password are required' });
      }

      if (password.length < 6) {
        return res.status(400).json({ msg: 'Password must be at least 6 characters long' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const existing = await User.findOne({ email: normalizedEmail });
      if (existing) return res.status(400).json({ msg: 'Email already exists' });

      const hashedPassword = await bcrypt.hash(password, 10);

      const newUser = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        password: hashedPassword,
        role: role || 'student',
        course,
      });

      const userResponse = newUser.toObject();
      delete userResponse.password;
      delete userResponse.resetPasswordOtp;
      delete userResponse.resetPasswordExpires;

      res.status(201).json(userResponse);
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  },

  // READ (All Students - Admin/Instructor)
  getAllStudents: async (req, res) => {
    try {
      const students = await User.find({ role: "student" }).select("-password -resetPasswordOtp -resetPasswordExpires");
      res.status(200).json(students);
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  },

  // READ (All Users - Admin Only, supports optional pagination)
  getAllUsers: async (req, res) => {
    try {
      const page = parseInt(req.query?.page) || 1;
      const limit = parseInt(req.query?.limit) || 0;
      let query = User.find().select('-password -resetPasswordOtp -resetPasswordExpires').sort({ createdAt: -1 });
      if (limit > 0 && typeof query.skip === 'function') {
        query = query.skip((page - 1) * limit).limit(limit);
      }
      const users = await query;
      res.status(200).json(users);
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  },

  // READ (Single User by ID - Authenticated Owner or Admin/Instructor)
  getUserById: async (req, res) => {
    try {
      const user = await User.findById(req.params.id).select('-password -resetPasswordOtp -resetPasswordExpires');
      if (!user) return res.status(404).json({ msg: 'User not found' });

      // Daily streak logic
      const now = new Date();
      const lastLoginDate = user.lastLogin ? new Date(user.lastLogin) : new Date(0);
      
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const lastDate = new Date(lastLoginDate.getFullYear(), lastLoginDate.getMonth(), lastLoginDate.getDate());
      
      const diffTime = today - lastDate;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      let updated = false;
      if (diffDays === 1) {
        user.streak = (user.streak || 0) + 1;
        user.lastLogin = now;
        updated = true;
      } else if (diffDays > 1) {
        user.streak = 1;
        user.lastLogin = now;
        updated = true;
      } else if (!user.lastLogin) {
        user.streak = 1;
        user.lastLogin = now;
        updated = true;
      }

      if (updated) {
        await user.save();
      }

      res.status(200).json(user);
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  },

  // UPDATE (Authenticated with IDOR and Role-Escalation Protection)
  updateUser: async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ msg: 'Authentication required' });
      }

      const isOwner = req.user._id.toString() === req.params.id;
      const isAdmin = req.user.role === 'admin';

      if (!isOwner && !isAdmin) {
        return res.status(403).json({ msg: 'You do not have permission to update this user' });
      }

      // Strictly whitelist allowed fields based on role
      const allowedUpdates = {};
      if (req.body.name !== undefined) allowedUpdates.name = req.body.name.trim();

      // Only administrators can modify roles, status, strikes, or streaks
      if (isAdmin) {
        if (req.body.role !== undefined) allowedUpdates.role = req.body.role;
        if (req.body.isActive !== undefined) allowedUpdates.isActive = req.body.isActive;
        if (req.body.strike !== undefined) allowedUpdates.strike = req.body.strike;
        if (req.body.streak !== undefined) allowedUpdates.streak = req.body.streak;
      }

      // Password change with validation
      if (req.body.password) {
        if (req.body.password.length < 6) {
          return res.status(400).json({ msg: 'Password must be at least 6 characters long' });
        }
        allowedUpdates.password = await bcrypt.hash(req.body.password, 10);
      }

      const updatedUser = await User.findByIdAndUpdate(
        req.params.id,
        allowedUpdates,
        { new: true, runValidators: true }
      ).select('-password -resetPasswordOtp -resetPasswordExpires');

      if (!updatedUser) return res.status(404).json({ msg: 'User not found' });

      res.status(200).json(updatedUser);
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  },

  // DELETE (Admin Only)
  deleteUser: async (req, res) => {
    try {
      if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ msg: 'Admin authorization required' });
      }

      const deletedUser = await User.findByIdAndDelete(req.params.id);
      if (!deletedUser) return res.status(404).json({ msg: 'User not found' });

      res.status(200).json({ msg: 'User deleted successfully' });
    } catch (err) {
      res.status(500).json({ msg: err.message });
    }
  }
};

module.exports = UserController;
