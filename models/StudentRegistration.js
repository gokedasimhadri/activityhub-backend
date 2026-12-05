const { Schema, model } = require('mongoose');

const schema = new Schema({
  IT: { type: Schema.Types.ObjectId, ref: 'IT', required: true },
  ITTitle: { type: String, default: '' },
  ITType: { type: String, default: '' },
  rollNumber: { type: String, required: true },
  studentName: { type: String, default: '' },
  formData: { type: Schema.Types.Mixed, default: {} },
  registeredAt: { type: Date, default: Date.now }
}, { collection: 'student_registrations' });

schema.index({ IT: 1, rollNumber: 1 }, { unique: true });
schema.index({ rollNumber: 1 });
schema.index({ registeredAt: -1 });

module.exports = model('StudentRegistration', schema);
