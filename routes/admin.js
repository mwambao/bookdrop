const express = require('express');
const router = express.Router();
const admin = require('../services/firebase');
const authMiddleware = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');

const db = () => admin.firestore();

// All admin routes require auth + admin role
router.use(authMiddleware, requireAdmin);

// ── GET /api/admin/books  ──────────────────────────────────────────────────
// Fetch all books, filter/sort in code — avoids composite index requirements
router.get('/books', async (req, res) => {
  const { user: filterUser, status: filterStatus, from, to } = req.query;

  const snap = await db().collection('books').get();

  const userCache = {};
  let books = await Promise.all(
    snap.docs.map(async d => {
      const data = d.data();
      if (!userCache[data.userId]) {
        const userSnap = await db().collection('users').doc(data.userId).get();
        userCache[data.userId] = userSnap.exists ? userSnap.data() : {};
      }
      return {
        id: d.id,
        ...data,
        userEmail: userCache[data.userId].email || data.userId,
        downloadedAt: data.downloadedAt?.toDate?.(),
        sentToKindleAt: data.sentToKindleAt?.toDate?.(),
      };
    })
  );

  if (filterUser)   books = books.filter(b => b.userId === filterUser);
  if (filterStatus) books = books.filter(b => b.status === filterStatus);
  if (from)         books = books.filter(b => b.downloadedAt >= new Date(from));
  if (to)           books = books.filter(b => b.downloadedAt <= new Date(to));

  books.sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
  books = books.slice(0, 500);

  res.json(books);
});

// ── GET /api/admin/stats  ──────────────────────────────────────────────────
router.get('/stats', async (req, res) => {
  const [booksSnap, usersSnap] = await Promise.all([
    db().collection('books').get(),
    db().collection('users').get(),
  ]);

  let totalDownloaded = 0;
  let totalSent = 0;
  let totalStorageMB = 0;

  booksSnap.forEach(d => {
    const data = d.data();
    if (data.status === 'downloaded') totalDownloaded++;
    if (data.status === 'sent') totalSent++;
    totalStorageMB += data.fileSizeMB || 0;
  });

  res.json({
    totalBooks: booksSnap.size,
    totalDownloaded,
    totalSent,
    totalUsers: usersSnap.size,
    totalStorageMB: parseFloat(totalStorageMB.toFixed(2)),
  });
});

// ── GET /api/admin/users  ──────────────────────────────────────────────────
router.get('/users', async (req, res) => {
  const snap = await db().collection('users').get();
  const users = snap.docs
    .map(d => ({ id: d.id, ...d.data(), createdAt: d.data().createdAt?.toDate?.() }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  res.json(users);
});

module.exports = router;
