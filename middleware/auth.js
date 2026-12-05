const jwt = require('jsonwebtoken');
const User = require('../models/User');
const CentralStudentAccount = require('../models/CentralStudentAccount');

const normalizeStudentAccount = (doc) => ({
  _id: doc._id,
  id: doc._id,
  name: doc.name,
  email: doc.email,
  role: 'student',
  department: doc.department || 'General',
  rollNumber: doc.roll || '',
  roll: doc.roll || '',
  college: doc.college || '',
  otherCollege: doc.otherCollege || '',
  gender: doc.gender || '',
  mobile: doc.mobile || '',
  year: doc.year || '',
  typeCode: doc.typeCode || '',
});

const resolveUserById = async (id) => {
  const student = await CentralStudentAccount.findById(id).select('-password').lean();
  if (student) return normalizeStudentAccount(student);
  return User.findById(id).select('-password');
};

exports.normalizeStudentAccount = normalizeStudentAccount;
exports.resolveUserById = resolveUserById;

exports.auth = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const { id } = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await resolveUserById(id);
    if (!req.user) throw new Error('no user');
    next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
};
exports.role = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'You do not have permission for this' });
