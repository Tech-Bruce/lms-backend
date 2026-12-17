const express = require('express');
const router = express.Router();
const {
  getAllCertifications,
  getCertificationById,
  createCertification,
  updateCertification,
  deleteCertification
} = require('../controllers/certificationController');
const { protect, restrictTo } = require('../middleware/protect');
const dynamicUpload = require('../config/dynamicUpload');
const upload = dynamicUpload('certifications');

router.route('/')
  .get(getAllCertifications)
  .post(protect, restrictTo('admin'), upload.single('image'), createCertification);

router.route('/:id')
  .get(getCertificationById)
  .put(protect, restrictTo('admin'), upload.single('image'), updateCertification)
  .delete(protect, restrictTo('admin'), deleteCertification);

module.exports = router;
