const express = require('express');
const LessonsController = require('../controllers/LessonsController');
const router = express.Router();
const dynamicUpload = require('../config/dynamicUpload');
const upload = dynamicUpload('lessons');
const { protect, restrictTo } = require('../middleware/protect');

// Public/Read Routes
router.get('/', LessonsController.getAll);
router.get('/module/:moduleId', LessonsController.getByModuleId);
router.get('/:id', LessonsController.getById);

// Instructor / Admin Management Routes
router.post('/', protect, restrictTo('admin', 'instructor'), upload.single('pdfFile'), LessonsController.create);
router.put('/:id', protect, restrictTo('admin', 'instructor'), upload.single('pdfFile'), LessonsController.update);
router.delete('/:id', protect, restrictTo('admin', 'instructor'), LessonsController.delete);

module.exports = router;

