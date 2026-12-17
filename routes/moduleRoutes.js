const express = require('express');
const moduleController = require('../controllers/moduleController');
const { protect, restrictTo } = require('../middleware/protect');

const router = express.Router();
router.get('/', moduleController.getAllModules);
router.get('/:moduleId', moduleController.getModuleById);
router.post('/', protect, restrictTo('admin', 'instructor'), moduleController.createModule);
router.put('/:moduleId', protect, restrictTo('admin', 'instructor'), moduleController.updateModule);
router.delete('/:moduleId', protect, restrictTo('admin', 'instructor'), moduleController.deleteModule);

module.exports = router;