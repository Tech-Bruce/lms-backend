const Certification = require('../models/Certification');
const fs = require('fs');
const path = require('path');

const deleteCertImageIfExists = (imageUrl) => {
  if (!imageUrl || !imageUrl.startsWith('/uploads/certifications/')) return;
  const filename = path.basename(imageUrl);
  const filePath = path.join(__dirname, '..', 'uploads', 'certifications', filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
};

const parseListField = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean);
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((s) => String(s).trim()).filter(Boolean);
    } catch {
      // Fallback to comma-separated string
    }
    return val.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
};

exports.getAllCertifications = async (req, res) => {
  try {
    const certifications = await Certification.find().sort({ createdAt: -1 });
    res.status(200).json(certifications);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.getCertificationById = async (req, res) => {
  try {
    const certification = await Certification.findById(req.params.id);
    if (!certification) {
      return res.status(404).json({ error: 'Certification not found' });
    }
    res.status(200).json(certification);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.createCertification = async (req, res) => {
  try {
    const body = { ...req.body };
    body.skillsAssessed = parseListField(body.skillsAssessed);
    body.prerequisites = parseListField(body.prerequisites);
    body.practicalComponents = parseListField(body.practicalComponents);
    body.price = Math.max(0, Number(body.price) || 0);

    if (req.file) {
      body.image = `/uploads/certifications/${req.file.filename}`;
    }

    const certification = await Certification.create(body);
    res.status(201).json(certification);
  } catch (error) {
    if (req.file) {
      deleteCertImageIfExists(`/uploads/certifications/${req.file.filename}`);
    }
    res.status(500).json({ error: error.message });
  }
};

exports.updateCertification = async (req, res) => {
  try {
    const existing = await Certification.findById(req.params.id);
    if (!existing) {
      if (req.file) {
        deleteCertImageIfExists(`/uploads/certifications/${req.file.filename}`);
      }
      return res.status(404).json({ error: 'Certification not found' });
    }

    const body = { ...req.body };
    if (body.skillsAssessed !== undefined) body.skillsAssessed = parseListField(body.skillsAssessed);
    if (body.prerequisites !== undefined) body.prerequisites = parseListField(body.prerequisites);
    if (body.practicalComponents !== undefined) body.practicalComponents = parseListField(body.practicalComponents);
    if (body.price !== undefined) body.price = Math.max(0, Number(body.price) || 0);

    if (req.file) {
      deleteCertImageIfExists(existing.image);
      body.image = `/uploads/certifications/${req.file.filename}`;
    }

    const certification = await Certification.findByIdAndUpdate(req.params.id, body, { new: true });
    res.status(200).json(certification);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.deleteCertification = async (req, res) => {
  try {
    const certification = await Certification.findByIdAndDelete(req.params.id);
    if (!certification) {
      return res.status(404).json({ error: 'Certification not found' });
    }
    deleteCertImageIfExists(certification.image);
    res.status(200).json({ message: 'Certification deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
