// ─────────────────────────────────────────────────────────────────────────────
// services/mailer.js — Send books to Kindle via Gmail SMTP
//
// Amazon's Send-to-Kindle service accepts emails sent to <address>@kindle.com.
// We use Nodemailer + a Gmail account with an App Password to send the file
// as an email attachment.
//
// Size limits to be aware of:
//   - Amazon accepts up to 50 MB per email
//   - Gmail's outgoing limit is 25 MB TOTAL message size
//   - Base64 encoding (used for attachments) inflates file size by ~37%
//   - So the practical safe limit for a single attachment via Gmail is ~17 MB
//
// For files between 17 MB and 50 MB, we auto-compress PDFs with Ghostscript.
// Ghostscript must be installed: brew install ghostscript (Mac) or
//   sudo apt install ghostscript (Raspberry Pi / Linux)
// ─────────────────────────────────────────────────────────────────────────────

const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');

const KINDLE_LIMIT_MB = 50; // Amazon's hard limit — files above this can't be emailed
const GMAIL_LIMIT_MB  = 17; // Practical Gmail limit after base64 encoding overhead

// Create a Nodemailer transporter using Gmail credentials from .env
function createTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD, // Use a Gmail App Password, not your real password
    },
  });
}

// Check if Ghostscript is installed on this machine
function gsAvailable() {
  try {
    execSync('gs --version', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Compress a PDF using Ghostscript's "ebook" preset.
// Returns the path to a temporary compressed file.
// The caller must delete this file when done.
function compressPdf(inputPath) {
  const tmp = path.join(os.tmpdir(), `bookdrop-${Date.now()}.pdf`);
  execSync(
    `gs -sDEVICE=pdfwrite -dCompatibilityLevel=1.4 -dPDFSETTINGS=/ebook ` +
    `-dNOPAUSE -dQUIET -dBATCH -sOutputFile="${tmp}" "${inputPath}"`,
    { stdio: 'ignore' }
  );
  return tmp;
}

async function sendToKindle(filePath, filename, kindleEmail) {
  if (!kindleEmail) {
    throw new Error('No Kindle email address configured');
  }

  let sendPath     = filePath;   // Path to the file we'll actually attach
  let sendFilename = filename;   // Filename the Kindle will see
  let tmpCompressed = null;      // Temp file path if we compressed — deleted after send

  const sizeMB = fs.statSync(filePath).size / 1048576;

  // Block files that exceed Amazon's limit entirely
  if (sizeMB > KINDLE_LIMIT_MB) {
    throw new Error(
      `File is ${sizeMB.toFixed(1)} MB — exceeds Amazon's ${KINDLE_LIMIT_MB} MB limit.`
    );
  }

  // If the file is too large for Gmail but under Amazon's limit, try compression
  if (sizeMB > GMAIL_LIMIT_MB && filename.toLowerCase().endsWith('.pdf')) {
    if (gsAvailable()) {
      console.log(`[mailer] ${filename} is ${sizeMB.toFixed(1)} MB — compressing with Ghostscript`);
      try {
        tmpCompressed = compressPdf(filePath);
        const compressedMB = fs.statSync(tmpCompressed).size / 1048576;
        console.log(`[mailer] compressed to ${compressedMB.toFixed(1)} MB`);

        if (compressedMB <= GMAIL_LIMIT_MB) {
          sendPath = tmpCompressed; // Send the compressed version
        } else {
          throw new Error(
            `File is ${sizeMB.toFixed(1)} MB and compressed to ${compressedMB.toFixed(1)} MB — ` +
            `still too large for Gmail's ${GMAIL_LIMIT_MB} MB limit. Transfer via USB instead.`
          );
        }
      } catch (e) {
        if (tmpCompressed) { try { fs.unlinkSync(tmpCompressed); } catch {} }
        throw e;
      }
    } else {
      // Ghostscript not installed — tell the user what to do
      throw new Error(
        `File is ${sizeMB.toFixed(1)} MB — exceeds Gmail's ~${GMAIL_LIMIT_MB} MB sending limit. ` +
        `Install Ghostscript (brew install ghostscript / sudo apt install ghostscript) ` +
        `to enable auto-compression, or transfer the file to your Kindle via USB.`
      );
    }
  }

  // Use the book title (without extension) as the email subject —
  // Amazon uses this as the document title on the Kindle
  const subject = path.basename(sendFilename, path.extname(sendFilename));

  try {
    const transporter = createTransport();
    await transporter.sendMail({
      from:        process.env.GMAIL_USER,
      to:          kindleEmail,
      subject,
      text:        `Your book "${subject}" is attached.`,
      attachments: [{ filename: sendFilename, path: sendPath }],
    });
  } finally {
    // Always clean up the temp compressed file, even if sending failed
    if (tmpCompressed) { try { fs.unlinkSync(tmpCompressed); } catch {} }
  }
}

module.exports = { sendToKindle, KINDLE_LIMIT_MB, GMAIL_LIMIT_MB };
