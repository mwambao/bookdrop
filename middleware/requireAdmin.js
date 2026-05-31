// ─────────────────────────────────────────────────────────────────────────────
// middleware/requireAdmin.js — Admin role guard
//
// Used after auth.js. Blocks the request with a 403 Forbidden response if the
// logged-in user doesn't have role: "admin" in their Firestore profile.
//
// Admin role is set manually in Firestore:
//   users/{userId}/role = "admin"
// ─────────────────────────────────────────────────────────────────────────────

module.exports = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};
