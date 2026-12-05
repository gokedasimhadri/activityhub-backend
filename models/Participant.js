const { Schema, model } = require('mongoose');
const schema = new Schema({
  IT: { type: Schema.Types.ObjectId, ref: 'IT', required: true },
  rollNumber: { type: String, required: true, uppercase: true, trim: true },
  name: { type: String, default: '', trim: true },
  recognition: { type: String, default: '' }
}, { timestamps: true });
schema.index({ IT: 1, rollNumber: 1 }, { unique: true });
schema.index({ rollNumber: 1 });
module.exports = model('Participant', schema);
