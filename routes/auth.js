const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const CentralStudentAccount = require('../models/CentralStudentAccount');
const { auth, normalizeStudentAccount } = require('../middleware/auth');

const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
const pub = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  role: u.role,
  department: u.department,
  rollNumber: u.rollNumber || u.roll || '',
  college: u.college || '',
  gender: u.gender || '',
  mobile: u.mobile || '',
  year: u.year || ''
});

// POST /api/auth/register (Faculty/Staff registration)
router.post('/register', async (req, res) => {
  const { name, email, password, department } = req.body;
  if (!name || !email || !password || password.length < 6) {
    return res.status(400).json({ message: 'Name, email and a password of 6+ characters are required' });
  }
  const cleanEmail = String(email).toLowerCase().trim();
  if (await User.findOne({ email: cleanEmail })) {
    return res.status(409).json({ message: 'This email is already registered' });
  }
  const hashedPassword = await bcrypt.hash(password, 10);
  const user = await User.create({
    name: name.trim(),
    email: cleanEmail,
    department: department || 'CSE',
    password: hashedPassword,
    role: 'faculty'
  });
  return res.status(201).json({ token: sign(user), user: pub(user) });
});

// POST /api/auth/student-register (Student registration)
router.post('/student-register', async (req, res) => {
  const { name, email, password, rollNumber, department } = req.body;
  if (!name || !email || !password || password.length < 6 || !rollNumber) {
    return res.status(400).json({ message: 'Name, email, roll number, and password (6+ chars) are required' });
  }
  const cleanEmail = String(email).toLowerCase().trim();
  const cleanRoll = String(rollNumber).toUpperCase().trim();

  if (await User.findOne({ email: cleanEmail })) {
    return res.status(409).json({ message: 'This email is already registered' });
  }
  if (await User.findOne({ rollNumber: cleanRoll })) {
    return res.status(409).json({ message: 'This roll number is already registered' });
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const user = await User.create({
    name: name.trim(),
    email: cleanEmail,
    rollNumber: cleanRoll,
    department: department || 'CSE',
    password: hashedPassword,
    role: 'student'
  });
  return res.status(201).json({ token: sign(user), user: pub(user) });
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const rawInput = String(req.body.email || req.body.rollNumber || '').trim();
  const pwd = String(req.body.password || '');
  if (!rawInput || !pwd) {
    return res.status(400).json({ message: 'Email or roll number and password are required' });
  }

  const lowerInput = rawInput.toLowerCase();
  const upperInput = rawInput.toUpperCase();

  // 1. Match student credentials from central_event_student_account collection
  const studentAcc = await CentralStudentAccount.findOne({
    $or: [
      { email: lowerInput },
      { roll: { $in: [rawInput, upperInput, lowerInput] } }
    ]
  });

  if (studentAcc) {
    const isMatch = studentAcc.password ? await bcrypt.compare(pwd, studentAcc.password) : false;
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    const normalized = normalizeStudentAccount(studentAcc);
    return res.json({ token: sign(studentAcc), user: pub(normalized) });
  }

  // 2. Fallback to existing User collection (e.g. admin/hod)
  const user = await User.findOne({
    $or: [
      { email: lowerInput },
      { rollNumber: upperInput }
    ]
  });

  if (!user) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  const isMatch = await bcrypt.compare(pwd, user.password);
  if (!isMatch) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  return res.json({ token: sign(user), user: pub(user) });
});

// GET /api/auth/me
router.get('/me', auth, (req, res) => {
  return res.json({ user: pub(req.user) });
});

module.exports = router;
