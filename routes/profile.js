// ─────────────────────────────────────────────────────────────────────────────
// routes/profile.js — User profile read and update
//
// GET  /api/profile  — returns the logged-in user's profile + download stats
// PATCH /api/profile — updates display name and/or Kindle email
// ─────────────────────────────────────────────────────────────────────────────

const express       = require('express');
const router        = express.Router();
const admin         = require('../services/firebase');
const authMiddleware = require('../middleware/auth');

const db = () => admin.firestore();

// All profile routes require the user to be logged in
router.use(authMiddleware);

// GET /api/profile
router.get('/', async (req, res) => {
  try {
    const snap = await db().collection('users').doc(req.user.uid).get();

    // Handle users who exist in Firebase Auth but don't have a Firestore doc yet
    // (e.g. created before the registration endpoint was set up)
    const data = snap.exists ? snap.data() : { email: req.user.email, role: 'user' };

    // Count how many books this user has downloaded and sent
    const booksSnap = await db().collection('books').where('userId', '==', req.user.uid).get();
    let downloaded = 0, sent = 0;
    booksSnap.forEach(d => {
      if (d.data().status === 'downloaded') downloaded++;
      if (d.data().status === 'sent')       sent++;
    });

    res.json({
      id:        req.user.uid,
      ...data,
      createdAt: data.createdAt?.toDate?.(),
      stats:     { downloaded, sent },
    });
  } catch (err) {
    console.error('[profile GET]', err.message);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// PATCH /api/profile
router.patch('/', async (req, res) => {
  try {
    const { displayName, kindleEmail } = req.body;
    const updates = {};
    if (displayName !== undefined) updates.displayName = String(displayName).trim();
    if (kindleEmail !== undefined) updates.kindleEmail  = String(kindleEmail).trim();

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    // set() with merge:true creates the document if it doesn't exist,
    // or merges the new fields into the existing one if it does.
    // Using update() would throw an error if the document is missing.
    await db().collection('users').doc(req.user.uid).set(updates, { merge: true });
    res.json({ success: true });
  } catch (err) {
    console.error('[profile PATCH]', err.message);
    res.status(500).json({ error: 'Failed to save profile' });
  }
});

module.exports = router;
