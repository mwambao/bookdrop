// ─────────────────────────────────────────────────────────────────────────────
// services/scraper.js — Book search and download via OceanofPDF
//
// This file uses Playwright (a headless browser automation library) to:
//   1. Search for a book title on oceanofpdf.com
//   2. Navigate to the best-matching result page
//   3. Submit the site's download form from within the real browser
//      (necessary because the site uses Cloudflare, which blocks plain HTTP requests)
//   4. Capture the downloaded file and save it to disk
//
// The stealth plugin makes the headless browser look like a real user browser,
// bypassing basic bot-detection checks.
// ─────────────────────────────────────────────────────────────────────────────

const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth');
chromium.use(stealth()); // Apply stealth patches to avoid bot detection

const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { URL } = require('url');

// Reuse a single browser instance across all searches to save memory and startup time.
// A new browser context (like an incognito window) is created per search instead.
let browser = null;

async function getBrowser() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({
      headless: true, // Run without a visible window
      // On Raspberry Pi, set CHROMIUM_PATH in .env to point to the system Chromium.
      // On Mac/Windows, leave it unset and Playwright uses its own bundled Chromium.
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [
        '--no-sandbox',              // Required when running as root (e.g. on a Pi)
        '--disable-setuid-sandbox',  // Same reason
        '--disable-dev-shm-usage',   // Prevents crashes on low-memory devices like the Pi
      ],
    });
  }
  return browser;
}

// Calculate a word-overlap similarity score between two strings.
// Used to pick the best search result when there are multiple matches.
// Returns a value between 0 (no match) and 1 (exact match).
function similarity(a, b) {
  a = a.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  b = b.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (a === b) return 1;
  const wordsA = new Set(a.split(/\s+/));
  const wordsB = b.split(/\s+/);
  const matches = wordsB.filter(w => wordsA.has(w)).length;
  return matches / Math.max(wordsA.size, wordsB.length, 1);
}

// Strip the OceanofPDF prefix from downloaded filenames.
// Example: "_OceanofPDF.com_Head_First_Python.pdf" → "Head_First_Python.pdf"
function cleanFilename(name) {
  return name.replace(/^_?OceanofPDF\.com_/i, '').replace(/[<>:"/\\|?*]/g, '_').trim();
}

function log(title, msg) {
  console.log(`[scraper] "${title}" — ${msg}`);
}

// Download a file from a URL and save it to disk, following HTTP redirects.
// Used as a fallback when the Playwright download event doesn't fire.
async function httpDownload(startUrl, destPath, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    let redirects = 0;

    const fetch = (url) => {
      if (++redirects > 15) return reject(new Error('Too many redirects'));

      let parsed;
      try { parsed = new URL(url); } catch { return reject(new Error(`Invalid URL: ${url}`)); }

      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.get({
        hostname: parsed.hostname,
        path:     parsed.pathname + parsed.search,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/pdf,application/epub+zip,application/octet-stream,*/*',
          ...extraHeaders,
        },
      }, (res) => {
        // Follow redirects (301, 302, etc.)
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          return fetch(new URL(res.headers.location, url).toString());
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }

        // If the server returns HTML instead of a file, the link is wrong
        const ct = res.headers['content-type'] || '';
        if (ct.includes('text/html')) {
          res.resume();
          return reject(new Error('Got HTML page instead of file'));
        }

        // Write the file to a temp path first, then rename on completion
        // This avoids leaving a partial file if the download is interrupted
        const tmp = destPath + '.part';
        const out = fs.createWriteStream(tmp);
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => {
            fs.renameSync(tmp, destPath);
            resolve();
          });
        });
        out.on('error', (e) => { try { fs.unlinkSync(tmp); } catch {} reject(e); });
        res.on('error',  (e) => { try { fs.unlinkSync(tmp); } catch {} reject(e); });
      });

      req.on('error', reject);
    };

    fetch(startUrl);
  });
}

// Extract a Google Drive file ID from various URL formats.
// Handles both /file/d/ID/view and ?id=ID style URLs.
function gdFileId(url) {
  const m = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
            url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

// Download a file hosted on Google Drive.
// Tries a direct HTTP download first, then falls back to the Playwright browser.
async function downloadFromGDrive(fileId, destPath, page) {
  const dlUrl = `https://drive.google.com/uc?id=${fileId}&export=download&confirm=1`;

  try {
    await httpDownload(dlUrl, destPath);
    return true;
  } catch { /* fall through to browser approach */ }

  try {
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.goto(dlUrl),
    ]);
    await dl.saveAs(destPath);
    return true;
  } catch { /* fall through */ }

  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export — search for a book and download it
// ─────────────────────────────────────────────────────────────────────────────
async function searchAndDownload(title, userId, downloadsDir, onProgress) {
  const b = await getBrowser();

  // Create an isolated browser context (like a fresh incognito window) per search.
  // This prevents cookies/sessions from one search affecting another.
  const context = await b.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    acceptDownloads: true, // Required for Playwright to intercept file downloads
  });

  try {
    const page = await context.newPage();

    // ── Step 1: Search ────────────────────────────────────────────────────────
    onProgress({ status: 'searching' });
    log(title, 'searching OceanofPDF');

    try {
      await page.goto(`https://oceanofpdf.com/?s=${encodeURIComponent(title)}`, {
        waitUntil: 'domcontentloaded', timeout: 30000,
      });
    } catch {
      return { success: false, reason: 'not_found', error: 'Search page timed out' };
    }

    // Find all book result links using common WordPress theme selectors
    const results = await page.$$eval(
      'article h2 a, .entry-title a, .post-title a, h2.title a, h3.entry-title a, .post a[rel="bookmark"]',
      els => els.map(a => ({ href: a.href, text: a.textContent.trim() }))
    ).catch(() => []);

    log(title, `${results.length} search results`);
    if (results.length === 0) return { success: false, reason: 'not_found' };

    // Pick the result whose title best matches what the user searched for
    let bestMatch = results[0];
    let bestScore = 0;
    for (const r of results) {
      const score = similarity(title, r.text);
      if (score > bestScore) { bestScore = score; bestMatch = r; }
    }
    log(title, `best match: "${bestMatch.text}" (score ${bestScore.toFixed(2)})`);

    // ── Step 2: Book page ─────────────────────────────────────────────────────
    try {
      await page.goto(bestMatch.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch {
      return { success: false, reason: 'not_found', error: 'Book page timed out' };
    }

    // Wait for JavaScript to inject the download forms into the page
    await page.waitForTimeout(2000);

    onProgress({ status: 'downloading' });

    // Make sure the user's download folder exists
    const userDir = path.join(downloadsDir, userId);
    fs.mkdirSync(userDir, { recursive: true });

    // Helper to generate a filename when the site doesn't provide one
    const fallbackName = (ext) =>
      `${title.replace(/[^a-zA-Z0-9 ]/g, '').trim().replace(/ /g, '_')}.${ext}`;

    // ── Step 3: Find OceanofPDF download forms ────────────────────────────────
    // OceanofPDF uses HTML <form> elements that POST to Fetching_Resource.php.
    // The filename is stored in a hidden <input name="filename"> field.
    // There are usually two forms: one for PDF and one for EPUB.
    const forms = await page.$$eval('form', forms => forms.map(f => ({
      action: f.action,
      inputs: Array.from(f.querySelectorAll('input')).map(i => ({
        name: i.name, value: i.value, type: i.type,
      })),
    }))).catch(() => []);

    const downloadForms = forms.filter(f =>
      f.action.includes('Fetching_Resource') ||
      f.inputs.some(i => i.name === 'filename' && /\.(pdf|epub)$/i.test(i.value))
    );

    log(title, `download forms found: ${downloadForms.length}`);

    // ── Strategy A: Submit the form inside the real browser ───────────────────
    // We click the submit button in Playwright rather than making a plain HTTP
    // POST, because the server checks Cloudflare session cookies that only the
    // browser holds. A raw HTTP POST gets a 403 Forbidden response.
    if (downloadForms.length > 0) {
      // Prefer PDF; fall back to the first form (likely EPUB)
      const pdfForm   = downloadForms.find(f => f.inputs.some(i => /\.pdf$/i.test(i.value)));
      const chosenForm = pdfForm || downloadForms[0];
      const filenameVal = chosenForm.inputs.find(i => i.name === 'filename')?.value || '';
      const ext      = /\.epub$/i.test(filenameVal) ? 'epub' : 'pdf';
      const filename = cleanFilename(filenameVal) || fallbackName(ext);

      log(title, `Strategy A: browser submit for ${filenameVal}`);
      try {
        // The download button is an <input type="image"> (a clickable image acting as submit)
        const pdfBtn = await page.$('form[action*="Fetching_Resource"] input[type="image"]');
        if (pdfBtn) {
          // The form has target="_blank", so clicking it opens a new browser tab.
          // We wait for that new tab to appear, then capture the file download from it.
          const [newPage] = await Promise.all([
            context.waitForEvent('page', { timeout: 20000 }),
            pdfBtn.click(),
          ]);

          log(title, `new tab: ${newPage.url()}`);

          // Wait for the download to start in the new tab
          const dl = await newPage.waitForEvent('download', { timeout: 30000 }).catch(() => null);

          if (dl) {
            const dlName = cleanFilename(dl.suggestedFilename()) || filename;
            const dlPath = path.join(userDir, dlName);
            await dl.saveAs(dlPath);
            await newPage.close().catch(() => {});

            if (fs.existsSync(dlPath) && fs.statSync(dlPath).size > 1024) {
              const { size } = fs.statSync(dlPath);
              log(title, `Strategy A succeeded: ${dlName} (${(size / 1048576).toFixed(2)} MB)`);
              return {
                success:    true,
                filename:   dlName,
                filePath:   dlPath,
                format:     /\.epub$/i.test(dlName) ? 'epub' : 'pdf',
                fileSizeMB: parseFloat((size / 1048576).toFixed(2)),
              };
            }
          }

          // If no download event fired, check whether the new tab navigated to a direct file URL
          await newPage.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
          const finalUrl = newPage.url();
          if (/\.(pdf|epub)(\?|#|$)/i.test(finalUrl)) {
            const filePath = path.join(userDir, filename);
            await httpDownload(finalUrl, filePath);
            await newPage.close().catch(() => {});
            if (fs.existsSync(filePath) && fs.statSync(filePath).size > 1024) {
              const { size } = fs.statSync(filePath);
              return { success: true, filename, filePath, format: ext, fileSizeMB: parseFloat((size / 1048576).toFixed(2)) };
            }
          }

          await newPage.close().catch(() => {});
          log(title, `Strategy A: new tab yielded no file`);
        }
      } catch (e) {
        log(title, `Strategy A failed: ${e.message}`);
      }
    }

    // ── Strategy B: Direct link or Google Drive (fallback for other sites) ────
    const allLinks = await page.$$eval('a', els =>
      els.map(a => ({ href: a.href, text: a.textContent.trim() }))
    ).catch(() => []);

    const relevant = allLinks.filter(l =>
      l.href.startsWith('http') && (
        /\.(pdf|epub)(\?|#|$)/i.test(l.href) ||
        l.href.includes('drive.google.com') ||
        l.href.includes('dropbox.com') ||
        l.href.includes('mediafire.com') ||
        /\b(pdf|epub|download)\b/i.test(l.text)
      )
    );

    for (const link of relevant) {
      log(title, `Strategy B: trying ${link.href}`);

      if (link.href.includes('drive.google.com')) {
        const fileId = gdFileId(link.href);
        if (fileId) {
          const ext = /epub/i.test(link.text) ? 'epub' : 'pdf';
          const filePath = path.join(userDir, fallbackName(ext));
          const ok = await downloadFromGDrive(fileId, filePath, page);
          if (ok && fs.existsSync(filePath) && fs.statSync(filePath).size > 1024) {
            const { size } = fs.statSync(filePath);
            return { success: true, filename: path.basename(filePath), filePath, format: ext, fileSizeMB: parseFloat((size / 1048576).toFixed(2)) };
          }
        }
        continue;
      }

      if (/\.(pdf|epub)(\?|#|$)/i.test(link.href)) {
        const ext = /\.epub/i.test(link.href) ? 'epub' : 'pdf';
        const rawName = decodeURIComponent(path.basename(new URL(link.href).pathname));
        const filename = cleanFilename(rawName) || fallbackName(ext);
        const filePath = path.join(userDir, filename);
        try {
          await httpDownload(link.href, filePath);
          if (fs.statSync(filePath).size > 1024) {
            const { size } = fs.statSync(filePath);
            return { success: true, filename, filePath, format: ext, fileSizeMB: parseFloat((size / 1048576).toFixed(2)) };
          }
        } catch (e) {
          log(title, `Strategy B direct download failed: ${e.message}`);
        }
        continue;
      }

      try {
        const [dl] = await Promise.all([
          page.waitForEvent('download', { timeout: 25000 }),
          page.goto(link.href),
        ]);
        const ext = /\.epub$/i.test(dl.suggestedFilename()) ? 'epub' : 'pdf';
        const filename = cleanFilename(dl.suggestedFilename()) || fallbackName(ext);
        const filePath = path.join(userDir, filename);
        await dl.saveAs(filePath);
        if (fs.statSync(filePath).size > 1024) {
          const { size } = fs.statSync(filePath);
          return { success: true, filename, filePath, format: ext, fileSizeMB: parseFloat((size / 1048576).toFixed(2)) };
        }
      } catch (e) {
        log(title, `Strategy B navigate failed: ${e.message}`);
      }
    }

    log(title, 'all strategies exhausted');
    return { success: false, reason: 'download_failed', error: 'Could not download — no working strategy found' };

  } catch (err) {
    console.error(`[scraper] Unexpected error for "${title}":`, err.message);
    return { success: false, reason: 'error', error: err.message };
  } finally {
    // Always close the browser context to free memory, even if something failed
    await context.close();
  }
}

// Close the shared browser cleanly when the Node.js process exits
process.on('exit', () => { if (browser) browser.close(); });

module.exports = { searchAndDownload };
