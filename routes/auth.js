// ─────────────────────────────────────────────────────────────────────────────
// routes/auth.js — User registration
//
// Firebase Authentication handles the actual email/password account creation
// in the browser. After Firebase creates the account, the frontend calls this
// endpoint to save the user's extra profile info (name, Kindle email, role)
// into Firestore so the rest of the app can access it.
// ─────────────────────────────────────────────────────────────────────────────

const express = require('express');
const router  = express.Router();
const admin   = require('../services/firebase');

// POST /api/auth/register
// Called by the browser immediately after Firebase creates the new user account.
// Saves the user profile to Firestore so routes can look up role and Kindle email.
router.post('/register', async (req, res) => {
  const { uid, displayName, email, kindleEmail } = req.body;
  if (!uid || !email) return res.status(400).json({ error: 'uid and email required' });

  // Verify the Firebase ID token to confirm the request is coming from a real
  // logged-in user and that the UID matches the token (prevents spoofing)
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const decoded = await admin.auth().verifyIdToken(header.slice(7));
    if (decoded.uid !== uid) return res.status(403).json({ error: 'UID mismatch' });
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }

  // Create the user document in Firestore
  // New users always get role: "user" — admin must be set manually in Firestore
  await admin.firestore().collection('users').doc(uid).set({
    displayName:  displayName || '',
    email,
    kindleEmail:  kindleEmail || '',
    role:         'user',
    createdAt:    admin.firestore.FieldValue.serverTimestamp(),
  });

  res.json({ success: true });
});

module.exports = router;
