const mongoose = require('mongoose');

const QuizSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    lessonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lesson',
      required: true,
      index: true,
    },
    passingScore: {
      type: Number,
      default: 70, // Percentage
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    timeLimit: {
      type: Number, // In minutes (null or 0 means untimed)
      default: null,
    },
    questions: [
      {
        question: {
          type: String,
          required: true,
          trim: true,
        },
        options: {
          type: [String],
          required: true,
          validate: {
            validator: (v) => Array.isArray(v) && v.length >= 2,
            message: 'Each question must have at least 2 options',
          },
        },
        correctAnswerIndex: {
          type: Number,
          required: true,
          min: 0,
        },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('Quiz', QuizSchema);
