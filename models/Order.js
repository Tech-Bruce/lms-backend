const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const orderSchema = new Schema(
  {
    orderId: {
      type: String,
      required: [true, 'Razorpay order ID is required'],
      unique: true,
      index: true,
      trim: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true,
    },
    courseId: {
      type: Schema.Types.ObjectId,
      ref: 'Course',
      required: [true, 'Course ID is required'],
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Order amount is required'],
      min: [0, 'Amount cannot be negative'],
    },
    currency: {
      type: String,
      required: true,
      default: 'INR',
      trim: true,
      uppercase: true,
    },
    status: {
      type: String,
      enum: ['created', 'paid', 'failed', 'refunded'],
      default: 'created',
      index: true,
    },
    paymentId: {
      type: String,
      default: null,
      trim: true,
    },
    receipt: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

// Prevent duplicate processing of the same Razorpay payment ID across orders.
// Uses a partial index so multiple uncompleted orders with paymentId: null or missing
// are not indexed, but once paymentId is set to a string, it must be globally unique.
orderSchema.index(
  { paymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentId: { $type: 'string' } },
  }
);

// Fast lookup compound index for user course orders
orderSchema.index({ userId: 1, courseId: 1, status: 1 });

module.exports = mongoose.model('Order', orderSchema);
