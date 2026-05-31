// ─────────────────────────────────────────────────────────────────────────────
// services/firebase.js — Firebase Admin SDK initialisation
//
// The Admin SDK runs on the SERVER only. It has full access to Firestore and
// Firebase Auth without needing a user to be logged in.
//
// Credentials come from the service account key you download from:
//   Firebase Console → Project Settings → Service Accounts → Generate new private key
// ─────────────────────────────────────────────────────────────────────────────

require('dotenv').config();
const admin = require('firebase-admin');

// Guard against initialising the app more than once (can happen with hot-reload)
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId:   process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // The private key is stored as a single line in .env with literal \n characters.
      // This replace() converts them back into real newlines before use.
      privateKey:  process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

// Export the initialised admin object so any other file can do:
//   const admin = require('./services/firebase');
//   admin.firestore().collection('books')...
module.exports = admin;
