// ─────────────────────────────────────────────────────────────────────────────
// server.js — Application entry point
//
// This file starts the Express web server and wires everything together:
//   - Serves the HTML/CSS/JS frontend from the /public folder
//   - Mounts API route handlers under /api/...
//   - Exposes the Firebase client config to the browser via /api/config
// ─────────────────────────────────────────────────────────────────────────────

require('dotenv').config(); // Load environment variables from .env file
const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();

// Parse incoming JSON request bodies (needed for POST/PATCH endpoints)
app.use(express.json());

// Serve all files in the /public folder as static assets (HTML, CSS, JS, images)
app.use(express.static(path.join(__dirname, 'public')));

// ── Firebase client config endpoint ──────────────────────────────────────────
// The browser needs these values to initialise Firebase Auth on the frontend.
// They are safe to expose publicly — Firebase security rules protect the data.
app.get('/api/config', (_req, res) => {
  res.json({
    apiKey:            process.env.FIREBASE_API_KEY,
    authDomain:        process.env.FIREBASE_AUTH_DOMAIN,
    projectId:         process.env.FIREBASE_PROJECT_ID,
    storageBucket:     process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId:             process.env.FIREBASE_APP_ID,
  });
});

// ── API route handlers ────────────────────────────────────────────────────────
// Each file in /routes handles a specific area of the application
app.use('/api/auth',    require('./routes/auth'));      // Registration
app.use('/api/books',   require('./routes/books'));     // Search, download, send
app.use('/api/admin',   require('./routes/admin'));     // Admin dashboard
app.use('/api/profile', require('./routes/profile'));   // User profile

// ── HTML page routes ──────────────────────────────────────────────────────────
// Map clean URLs to their corresponding HTML files in /public
const pages = {
  '/':          'index',      // Search & download page
  '/downloads': 'downloads',  // User's downloaded books
  '/admin':     'admin',      // Admin dashboard
  '/profile':   'profile',    // Account settings
  '/login':     'login',      // Sign in / register
};

Object.entries(pages).forEach(([route, file]) => {
  app.get(route, (_req, res) =>
    res.sendFile(path.join(__dirname, 'public', `${file}.html`))
  );
});

// ── Startup ───────────────────────────────────────────────────────────────────
// Make sure the downloads directory exists before accepting requests
const downloadsDir = process.env.DOWNLOADS_DIR || './downloads';
fs.mkdirSync(downloadsDir, { recursive: true });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`BookDrop running on http://localhost:${PORT}`));
