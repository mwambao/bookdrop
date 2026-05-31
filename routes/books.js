const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const admin = require('../services/firebase');
const auth = require('../middleware/auth');
const { searchAndDownload } = require('../services/scraper');
const { sendToKindle, KINDLE_LIMIT_MB, GMAIL_LIMIT_MB } = require('../services/mailer');

const db = () => admin.firestore();
const DOWNLOADS_DIR = () => process.env.DOWNLOADS_DIR || './downloads';

// Helper: write an SSE event to the response
function sse(res, data) {
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// ── POST /api/books/search  ────────────────────────────────────────────────
// Accepts { titles: ["...", "..."] }, streams SSE progress back
router.post('/search', auth, async (req, res) => {
  const rawTitles = req.body.titles;
  if (!Array.isArray(rawTitles) || rawTitles.length === 0) {
    return res.status(400).json({ error: 'titles must be a non-empty array' });
  }

  const titles = rawTitles.map(t => String(t).trim()).filter(Boolean);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let cancelled = false;
  req.on('close', () => { cancelled = true; });

  const firestore = db();
  const userId = req.user.uid;
  const downloadsDir = DOWNLOADS_DIR();

  for (const title of titles) {
    if (cancelled) break;
    sse(res, { title, status: 'searching' });

    // Duplicate check — two equality filters, status checked in code (no composite index needed)
    const existing = await firestore
      .collection('books')
      .where('userId', '==', userId)
      .where('titleLower', '==', title.toLowerCase())
      .get();

    const alreadyHave = existing.docs.find(d => ['downloaded', 'sent'].includes(d.data().status));
    if (alreadyHave) {
      const doc = alreadyHave.data();
      sse(res, {
        title,
        status: 'already_downloaded',
        filename: doc.filename,
        downloadedAt: doc.downloadedAt?.toDate?.()?.toISOString(),
        bookId: alreadyHave.id,
      });
      continue;
    }

    // Scrape & download
    const result = await searchAndDownload(
      title,
      userId,
      downloadsDir,
      (progress) => sse(res, { title, ...progress })
    );

    if (!result.success) {
      // Record failure
      await firestore.collection('books').add({
        userId,
        title,
        titleLower: title.toLowerCase(),
        filename: null,
        format: null,
        filePath: null,
        fileSizeMB: null,
        downloadedAt: admin.firestore.FieldValue.serverTimestamp(),
        sentToKindleAt: null,
        status: 'failed',
        errorMessage: result.error || result.reason || 'Unknown error',
      });

      sse(res, { title, status: result.reason === 'not_found' ? 'not_found' : 'error', error: result.error });
      continue;
    }

    // Persist to Firestore
    const ref = await firestore.collection('books').add({
      userId,
      title,
      titleLower: title.toLowerCase(),
      filename: result.filename,
      format: result.format,
      filePath: result.filePath,
      fileSizeMB: result.fileSizeMB,
      downloadedAt: admin.firestore.FieldValue.serverTimestamp(),
      sentToKindleAt: null,
      status: 'downloaded',
      errorMessage: null,
    });

    sse(res, {
      title,
      status: 'done',
      bookId: ref.id,
      filename: result.filename,
      format: result.format,
      fileSizeMB: result.fileSizeMB,
      oversized: result.fileSizeMB > GMAIL_LIMIT_MB,
    });
  }

  sse(res, { status: 'complete' });
  res.end();
});

// ── GET /api/books  ────────────────────────────────────────────────────────
router.get('/', auth, async (req, res) => {
  const snap = await db()
    .collection('books')
    .where('userId', '==', req.user.uid)
    .get();

  const books = snap.docs
    .map(d => ({ id: d.id, ...d.data(), downloadedAt: d.data().downloadedAt?.toDate?.(), sentToKindleAt: d.data().sentToKindleAt?.toDate?.() }))
    .filter(b => ['downloaded', 'sent'].includes(b.status))
    .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));

  res.json(books);
});

// ── POST /api/books/:id/send  ──────────────────────────────────────────────
router.post('/:id/send', auth, async (req, res) => {
  const kindleEmail = req.user.kindleEmail;
  if (!kindleEmail) {
    return res.status(400).json({ error: 'No Kindle email configured. Set it in Profile.' });
  }

  const ref = db().collection('books').doc(req.params.id);
  const snap = await ref.get();

  if (!snap.exists || snap.data().userId !== req.user.uid) {
    return res.status(404).json({ error: 'Book not found' });
  }

  const book = snap.data();

  if (book.fileSizeMB > KINDLE_LIMIT_MB) {
    return res.status(400).json({
      error: `File is ${book.fileSizeMB} MB — exceeds Amazon's ${KINDLE_LIMIT_MB} MB limit.`,
    });
  }

  if (!fs.existsSync(book.filePath)) {
    return res.status(400).json({ error: 'File not found on disk' });
  }

  try {
    await sendToKindle(book.filePath, book.filename, kindleEmail);
    await ref.update({
      sentToKindleAt: admin.firestore.FieldValue.serverTimestamp(),
      status: 'sent',
    });
    res.json({ success: true });
  } catch (err) {
    console.error('Send-to-Kindle error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/books/send-all  ──────────────────────────────────────────────
router.post('/send-all', auth, async (req, res) => {
  const kindleEmail = req.user.kindleEmail;
  if (!kindleEmail) {
    return res.status(400).json({ error: 'No Kindle email configured.' });
  }

  const snap = await db()
    .collection('books')
    .where('userId', '==', req.user.uid)
    .get();

  const results = [];
  for (const doc of snap.docs.filter(d => d.data().status === 'downloaded')) {
    const book = doc.data();
    if (book.fileSizeMB > KINDLE_LIMIT_MB || !fs.existsSync(book.filePath)) {
      results.push({ id: doc.id, filename: book.filename, success: false, error: 'Oversized or missing file' });
      continue;
    }
    try {
      await sendToKindle(book.filePath, book.filename, kindleEmail);
      await doc.ref.update({
        sentToKindleAt: admin.firestore.FieldValue.serverTimestamp(),
        status: 'sent',
      });
      results.push({ id: doc.id, filename: book.filename, success: true });
    } catch (err) {
      results.push({ id: doc.id, filename: book.filename, success: false, error: err.message });
    }
  }

  res.json({ results });
});

// ── DELETE /api/books/:id  ─────────────────────────────────────────────────
router.delete('/:id', auth, async (req, res) => {
  const ref = db().collection('books').doc(req.params.id);
  const snap = await ref.get();

  if (!snap.exists || snap.data().userId !== req.user.uid) {
    return res.status(404).json({ error: 'Book not found' });
  }

  const { filePath } = snap.data();
  try { fs.unlinkSync(filePath); } catch { /* file already gone */ }

  await ref.delete();
  res.json({ success: true });
});

module.exports = router;
