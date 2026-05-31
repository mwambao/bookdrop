// ─────────────────────────────────────────────────────────────────────────────
// middleware/auth.js — Token verification middleware
//
// Every protected API route runs this middleware first.
// The browser sends a Firebase ID token in the Authorization header:
//   Authorization: Bearer <token>
//
// This middleware:
//   1. Extracts the token from the header
//   2. Verifies it with Firebase (checks it's valid and not expired)
//   3. Looks up the user's Firestore profile to get their role and Kindle email
//   4. Attaches the user info to req.user so route handlers can use it
// ─────────────────────────────────────────────────────────────────────────────

const admin = require('../services/firebase');

module.exports = async (req, res, next) => {
  const header = req.headers.authorization;

  // Token must be present and follow the "Bearer <token>" format
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const token = header.slice(7); // Remove the "Bearer " prefix

  try {
    // Ask Firebase to verify the token — throws if invalid or expired
    const decoded = await admin.auth().verifyIdToken(token);
    req.user = decoded; // decoded contains uid, email, etc.

    // Fetch extra fields stored in Firestore (role, kindleEmail)
    // These aren't in the Firebase token itself
    const snap = await admin.firestore().collection('users').doc(decoded.uid).get();
    if (snap.exists) {
      const data = snap.data();
      req.user.role        = data.role        || 'user';
      req.user.kindleEmail = data.kindleEmail || null;
      req.user.displayName = data.displayName || decoded.name || '';
    } else {
      // User document not yet created (e.g. first login before profile is saved)
      req.user.role        = 'user';
      req.user.kindleEmail = null;
    }

    next(); // Pass control to the actual route handler
  } catch (err) {
    // Log the real error server-side so you can diagnose issues
    console.error('[auth] Token verification failed:', err.code, err.message);
    return res.status(401).json({ error: 'Invalid or expired token', detail: err.code });
  }
};
