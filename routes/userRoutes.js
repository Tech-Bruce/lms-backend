const express = require('express');
const router = express.Router();

const UserController = require('../controllers/userController');
const { protect, restrictTo } = require('../middleware/protect');

router.get('/', protect, restrictTo('admin'), UserController.getAllUsers);    
router.post('/', protect, restrictTo('admin'), UserController.createUser);
router.get('/students', protect, restrictTo('admin', 'instructor'), UserController.getAllStudents);
router.get('/:id', protect, UserController.getUserById);
router.put('/:id', protect, UserController.updateUser);
router.delete('/:id', protect, restrictTo('admin'), UserController.deleteUser);

module.exports = router;
