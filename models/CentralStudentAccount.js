const { Schema, model } = require('mongoose');

const centralStudentAccountSchema = new Schema({
  name: { type: String, trim: true },
  college: { type: String, default: '' },
  otherCollege: { type: String, default: '' },
  roll: { type: String, trim: true },
  gender: { type: String, default: '' },
  mobile: { type: String, default: '' },
  email: { type: String, lowercase: true, trim: true },
  department: { type: String, default: 'General' },
  year: { type: String, default: '' },
  password: { type: String },
  typeCode: { type: String, default: '' },
}, {
  collection: 'central_event_student_account',
  timestamps: true,
  strict: false,
});

module.exports = model('CentralStudentAccount', centralStudentAccountSchema);
