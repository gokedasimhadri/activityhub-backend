const router = require('express').Router();
const IT = require('../models/IT');
const StudentRegistration = require('../models/StudentRegistration');
const { auth, resolveUserById } = require('../middleware/auth');
const { TYPES } = require('../config/types');
const unifiedIntegration = require('../services/unifiedIntegration');
const { fetchStudentByRollNumber } = require('../services/studentApiService');

// Middleware: student-only authorization
const studentAuth = (req, res, next) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ message: 'Students only' });
  }
  next();
};

// Optional auth helper: populates req.user if valid token provided, but doesn't reject if not
const optionalAuth = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (token) {
      const jwt = require('jsonwebtoken');
      const { id } = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await resolveUserById(id);
    }
  } catch {
    // Ignore invalid token in optionalAuth
  }
  next();
};


/**
 * GET /api/student/lookup/:rollNumber
 * Secure server-side lookup using the confidential Student API
 */
router.get('/lookup/:rollNumber', async (req, res) => {
  try {
    const student = await fetchStudentByRollNumber(req.params.rollNumber);
    if (!student) {
      return res.status(404).json({ success: false, message: 'Student not found in official registry' });
    }
    return res.json({ success: true, student });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/student/events
 * Public or authenticated list of events available to students
 * Merges released events from Unified Portal and local events
 */
router.get('/events', optionalAuth, async (req, res) => {
  try {
    const studentRoll = req.user?.rollNumber || '';

    // 1. Fetch published events released from Unified Portal (Faculty Coordinator)
    let unifiedevents = [];
    try {
      unifiedevents = await unifiedIntegration.getPublishedUnifiedevents({ rollNumber: studentRoll });
    } catch (uErr) {
      console.warn('Could not fetch Unified Portal events:', uErr.message);
    }

    // Only events where cards have been added and released by the Faculty Coordinator are visible to students
    res.json(unifiedevents);
  } catch (err) {
    console.error('Error fetching student events:', err);
    res.status(500).json({ message: 'Failed to retrieve events' });
  }
});


/**
 * GET /api/student/events/:id
 * IT details & registration form configuration
 */
router.get('/events/:id', optionalAuth, async (req, res) => {
  try {
    const actId = req.params.id;
    const studentRoll = req.user?.rollNumber || '';

    // 1. Check if this is a Unified IT
    try {
      const unifiedAct = await unifiedIntegration.getUnifiedITById(actId, { rollNumber: studentRoll });
      if (unifiedAct) {
        return res.json(unifiedAct);
      }
    } catch (uErr) {
      console.warn('Unified IT lookup warning:', uErr.message);
    }

    // 2. Fall back to local IT
    const a = await IT.findById(actId).lean();
    if (!a) {
      return res.status(404).json({ message: 'IT not found' });
    }

    if (a.targetAudience === 'Faculty') {
      return res.status(403).json({ message: 'This IT is restricted to Faculty only' });
    }

    const typeConfig = TYPES[a.type];
    const typeInfo = typeConfig || { label: a.type, color: '#2b4fd8' };
    const fields = typeConfig?.fields || [
      { key: 'contactHours', label: 'Contact hours', type: 'number' },
      { key: 'resourcePerson', label: 'Resource person / Instructor', type: 'text' }
    ];

    let isRegistered = false;
    if (studentRoll) {
      const existing = await StudentRegistration.findOne({
        IT: a._id,
        rollNumber: studentRoll.toUpperCase()
      });
      isRegistered = !!existing;
    }

    res.json({
      _id: a._id,
      title: a.title,
      type: a.type,
      ITType: typeInfo.label,
      typeInfo,
      fields,
      department: a.department,
      academicYear: a.academicYear,
      startDate: a.startDate,
      endDate: a.endDate,
      description: a.description,
      details: a.details || {},
      targetAudience: a.targetAudience || 'Both',
      isEnabled: a.isEnabled !== false,
      isRegistered,
      isUnified: false
    });
  } catch (err) {
    console.error('Error fetching IT details:', err);
    res.status(500).json({ message: 'Failed to retrieve IT details' });
  }
});

/**
 * POST /api/student/register/:id
 * Student registers for an IT (Unified Portal or Local)
 */
router.post('/register/:id', auth, studentAuth, async (req, res) => {
  try {
    const actId = req.params.id;
    const cleanRoll = String(req.user.rollNumber || req.body.rollNumber || '').toUpperCase().trim();

    if (!cleanRoll) {
      return res.status(400).json({ message: 'Roll number is required for registration' });
    }

    // 1. Check if this is a Unified Portal IT
    const unifiedAct = await unifiedIntegration.getUnifiedITById(actId, { rollNumber: cleanRoll });
    if (unifiedAct) {
      try {
        const regResult = await unifiedIntegration.registerStudentForUnifiedIT(actId, {
          rollNumber: cleanRoll,
          studentName: req.body.studentName || req.body.participantName || req.user.name,
          email: req.body.email || req.user.email,
          phone: req.body.phone || '',
          branch: req.body.branch || req.body.department || req.user.department || 'CSE',
          gender: req.body.gender || 'Male',
          academicYear: req.body.academicYear || unifiedAct.academicYear || '2026-27',
          additionalFields: req.body.additionalFields || req.body.formData || {}
        });

        if (regResult.alreadyRegistered) {
          try {
            await StudentRegistration.create({
              IT: unifiedAct._id,
              ITTitle: unifiedAct.title,
              ITType: unifiedAct.ITType || 'University IT',
              rollNumber: cleanRoll,
              studentName: req.body.studentName || req.user.name || '',
              formData: {
                ...req.body,
                registrationId: regResult.registrationId,
                source: 'UNIFIED_PORTAL'
              }
            });
          } catch { }
          return res.status(409).json({ message: regResult.message });
        }

        // Also cache locally in StudentRegistration for student's /my-registrations
        try {
          await StudentRegistration.create({
            IT: unifiedAct._id,
            ITTitle: unifiedAct.title,
            ITType: unifiedAct.ITType || 'University IT',
            rollNumber: cleanRoll,
            studentName: req.body.studentName || req.user.name || '',
            formData: {
              ...req.body,
              registrationId: regResult.registrationId,
              source: 'UNIFIED_PORTAL'
            }
          });
        } catch (cacheErr) {
          // ignore duplicate in local cache
        }

        return res.status(201).json({
          success: true,
          message: 'Successfully registered for IT!',
          ...regResult
        });
      } catch (uRegErr) {
        return res.status(400).json({ message: uRegErr.message || 'Unified registration error' });
      }
    }

    // 2. Handle Local IT registration
    const IT = await IT.findById(actId);
    if (!IT) {
      return res.status(404).json({ message: 'IT not found' });
    }

    if (IT.targetAudience === 'Faculty') {
      return res.status(403).json({ message: 'This IT is restricted to Faculty only' });
    }

    if (IT.isEnabled === false && IT.status !== 'approved') {
      return res.status(400).json({ message: 'This IT is not currently accepting registrations' });
    }

    // Check duplicate registration
    const existing = await StudentRegistration.findOne({ IT: actId, rollNumber: cleanRoll });
    if (existing) {
      return res.status(409).json({ message: 'You have already registered for this IT' });
    }

    const typeInfo = TYPES[IT.type];
    const reg = await StudentRegistration.create({
      IT: IT._id,
      ITTitle: IT.title,
      ITType: typeInfo?.label || IT.type,
      rollNumber: cleanRoll,
      studentName: req.user.name || '',
      formData: req.body.formData || req.body
    });

    res.status(201).json(reg);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'You have already registered for this IT' });
    }
    console.error('Registration error:', err);
    res.status(500).json({ message: 'Failed to complete registration' });
  }
});

/**
 * GET /api/student/my-registrations
 * List current student's registered events (Local & Unified)
 */
router.get('/my-registrations', auth, studentAuth, async (req, res) => {
  try {
    const rollNumber = String(req.user.rollNumber || '').toUpperCase().trim();
    if (!rollNumber) {
      return res.json([]);
    }

    const [unifiedRegs, regs] = await Promise.all([
      unifiedIntegration.getStudentUnifiedRegistrations(rollNumber).catch(() => []),
      StudentRegistration.find({ rollNumber })
        .populate('IT')
        .sort({ registeredAt: -1 })
        .lean()
    ]);

    const seenRegIds = new Set();
    const seenTitles = new Set();

    const unifiedFormatted = (unifiedRegs || []).map((u) => {
      if (u.formData?.registrationId) seenRegIds.add(u.formData.registrationId);
      if (u.IT?.title) seenTitles.add(u.IT.title);
      return u;
    });

    const localFormatted = [];
    for (const r of regs) {
      const regId = r.formData?.registrationId;
      const act = r.IT || {};
      const title = act.title || r.ITTitle || 'Registered IT';
      if ((regId && seenRegIds.has(regId)) || (r.formData?.source === 'UNIFIED_PORTAL' && seenTitles.has(title))) {
        continue;
      }
      const typeKey = act.type || (r.ITType || '').toLowerCase().replace(/[^a-z]/g, '_');
      const typeInfo = TYPES[typeKey] || { label: r.ITType || act.type || 'IT', color: '#2b4fd8' };
      localFormatted.push({
        _id: r._id,
        registeredAt: r.registeredAt,
        paymentStatus: r.formData?.paymentStatus || 'FREE',
        paymentId: r.formData?.paymentId || null,
        feeAmount: r.formData?.feeAmount || 0,
        formData: r.formData || {},
        IT: {
          _id: act._id || r.IT,
          title,
          type: typeKey,
          ITType: typeInfo.label,
          department: act.department || '—',
          startDate: act.startDate,
          endDate: act.endDate
        },
        typeInfo
      });
    }

    const combined = [...unifiedFormatted, ...localFormatted].sort(
      (a, b) => new Date(b.registeredAt || 0) - new Date(a.registeredAt || 0)
    );

    res.json(combined);
  } catch (err) {
    console.error('Error fetching student registrations:', err);
    res.status(500).json({ message: 'Failed to retrieve your registrations' });
  }
});

/**
 * GET /api/student/my-payments
 * List current student's payment transactions for registered events
 */
router.get('/my-payments', auth, studentAuth, async (req, res) => {
  try {
    const rollNumber = String(req.user.rollNumber || '').toUpperCase().trim();
    if (!rollNumber) {
      return res.json({ success: true, count: 0, totalPaid: 0, payments: [] });
    }

    const unifiedRegs = await unifiedIntegration.getStudentUnifiedRegistrations(rollNumber).catch(() => []);

    const paymentRecords = (unifiedRegs || []).map((u) => {
      const feeVal = u.feeAmount || u.payment?.amount || 0;
      const rawStatus = u.paymentStatus || (feeVal > 0 ? (u.isPaid ? 'PAID' : 'PENDING') : 'FREE');
      const pStatus = String(rawStatus).toUpperCase();
      const isPaid = pStatus === 'PAID';

      return {
        _id: u._id,
        registrationId: u.formData?.registrationId || String(u._id),
        ITTitle: u.IT?.title || 'University IT',
        ITType: u.IT?.ITType || u.typeInfo?.label || 'IT',
        department: u.IT?.department || 'University Central',
        startDate: u.IT?.startDate,
        endDate: u.IT?.endDate,
        amount: feeVal,
        currency: 'INR',
        paymentStatus: pStatus,
        isPaid,
        paymentId: u.paymentId || u.payment?.paymentId || null,
        orderId: u.payment?.orderId || null,
        paidAt: u.payment?.paidAt || (isPaid ? u.registeredAt : null),
        registeredAt: u.registeredAt,
        studentName: u.formData?.studentName || req.user.name,
        rollNumber: rollNumber,
        source: 'UNIFIED_PORTAL'
      };
    });

    const totalPaid = paymentRecords
      .filter((p) => p.isPaid)
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    const paidCount = paymentRecords.filter((p) => p.isPaid).length;
    const pendingCount = paymentRecords.filter((p) => p.paymentStatus === 'PENDING').length;

    res.json({
      success: true,
      count: paymentRecords.length,
      paidCount,
      pendingCount,
      totalPaid,
      payments: paymentRecords
    });
  } catch (err) {
    console.error('Error fetching student payments:', err);
    res.status(500).json({ success: false, message: 'Failed to retrieve payment records' });
  }
});

/**
 * POST /api/student/initiate-payment
 * Generate or fetch Razorpay order for pending IT registration
 */
router.post('/initiate-payment', auth, studentAuth, async (req, res) => {
  try {
    const { registrationNumber, ITId } = req.body;
    const cleanRoll = String(req.user.rollNumber || '').toUpperCase().trim();
    if (!registrationNumber && !ITId) {
      return res.status(400).json({ success: false, message: 'Registration number or IT ID is required' });
    }

    const payOrder = await unifiedIntegration.initiateStudentPayment({
      registrationNumber: registrationNumber || ITId,
      rollNumber: cleanRoll,
      user: req.user
    });

    return res.json(payOrder);
  } catch (err) {
    console.error('Error initiating student payment:', err);
    return res.status(500).json({ success: false, message: err.message || 'Payment initiation failed' });
  }
});

/**
 * POST /api/student/verify-payment
 * Verify online Razorpay payment for student registration
 */
router.post('/verify-payment', auth, studentAuth, async (req, res) => {
  try {
    const { registrationNumber, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;
    await unifiedIntegration.verifyStudentITPayment({
      registrationNumber,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature
    });
    return res.json({ success: true, message: 'Payment verified and registration confirmed! 🎉' });
  } catch (err) {
    console.error('Error in student verify-payment:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
