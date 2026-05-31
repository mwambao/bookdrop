# BookDrop

A self-hosted web app that lets you search for books, download them as PDF or EPUB, and send them directly to your Kindle — all from a browser on your local network.

Designed to run on a **Raspberry Pi** so everyone in your household can use it from their phone or laptop without installing anything.

---

## How it works

1. Type one or more book titles on the Search page (comma-separated)
2. BookDrop searches OceanofPDF, downloads each book automatically
3. Go to Downloads and click **Send to Kindle** — the book arrives on your Kindle in seconds

---

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Node.js + Express |
| Frontend | HTML, CSS, Vanilla JavaScript |
| Auth & Database | Firebase (Authentication + Firestore) |
| Scraping | Playwright (headless Chromium) |
| Email | Nodemailer via Gmail SMTP |

---

## Prerequisites

- Node.js 18 or later
- A [Firebase project](https://console.firebase.google.com) with **Email/Password** authentication enabled
- A Gmail account with an [App Password](https://myaccount.google.com/apppasswords) set up
- Ghostscript (for auto-compressing large PDFs before emailing)

---

## Local setup (Mac / Windows)

### 1. Clone the repo and install dependencies

```bash
git clone <your-repo-url>
cd bookdrop
npm install
```

### 2. Install the Playwright browser

```bash
npx playwright install chromium
```

### 3. Install Ghostscript

**Mac:**
```bash
brew install ghostscript
```

**Windows:**  
Download from [ghostscript.com/releases](https://ghostscript.com/releases/gsdnld.html) and install, then add it to your PATH.

### 4. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in all values. See the [Environment variables](#environment-variables) section below.

### 5. Start the server

```bash
npm start
# or for development with auto-restart:
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Raspberry Pi deployment

### 1. Install Node.js on the Pi

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # should show v20.x or later
```

### 2. Install system dependencies

```bash
# Chromium browser (used by the scraper)
sudo apt install -y chromium-browser

# Ghostscript (used to compress large PDFs before emailing)
sudo apt install -y ghostscript
```

### 3. Copy the app to the Pi

Run this from your Mac/PC (not on the Pi):

```bash
rsync -av --exclude node_modules --exclude .env \
  /path/to/bookdrop/ pi@<PI_IP>:~/bookdrop/
```

### 4. Install npm dependencies on the Pi

```bash
ssh pi@<PI_IP>
cd ~/bookdrop
npm install
```

### 5. Download the Playwright browser on the Pi

```bash
npx playwright install chromium
```

> **Note:** Even though system Chromium is installed, Playwright needs its own
> compatible version of the headless browser. This downloads ~90 MB.

### 6. Create the `.env` file on the Pi

```bash
cp .env.example .env
nano .env   # fill in all values
```

### 7. Install PM2 and start the app

PM2 keeps the app running in the background and restarts it automatically after a reboot.

```bash
sudo npm install -g pm2
pm2 start server.js --name bookdrop
pm2 save             # save process list so it survives reboots
pm2 startup          # follow the printed command to enable auto-start
```

### 8. Access the app

From any device on your local network:

```
http://<PI_IP>:3000
```

Find your Pi's IP address with: `hostname -I`

### Optional: serve on port 80 (no port number in the URL)

```bash
sudo apt install -y nginx
```

Create `/etc/nginx/sites-available/bookdrop`:

```nginx
server {
    listen 80;
    location / {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/bookdrop /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl restart nginx
```

Now the app is accessible at `http://<PI_IP>` with no port number.

---

### Updating the Pi after making changes on your Mac

```bash
# From your Mac — sync files and restart
rsync -av --exclude node_modules --exclude .env \
  /path/to/bookdrop/ pi@<PI_IP>:~/bookdrop/ \
  && ssh pi@<PI_IP> "cd ~/bookdrop && npm install && pm2 restart bookdrop"
```

---

## Environment variables

Copy `.env.example` to `.env` and fill in the following:

| Variable | Where to get it |
|---|---|
| `FIREBASE_PROJECT_ID` | Firebase Console → Project Settings → General |
| `FIREBASE_CLIENT_EMAIL` | Firebase Console → Project Settings → Service Accounts → Generate new private key |
| `FIREBASE_PRIVATE_KEY` | Same JSON file — paste as one line with `\n` for newlines, wrapped in double quotes |
| `FIREBASE_API_KEY` | Firebase Console → Project Settings → Your apps → Web app config |
| `FIREBASE_AUTH_DOMAIN` | Same web app config |
| `FIREBASE_STORAGE_BUCKET` | Same web app config |
| `FIREBASE_MESSAGING_SENDER_ID` | Same web app config |
| `FIREBASE_APP_ID` | Same web app config |
| `GMAIL_USER` | Your Gmail address |
| `GMAIL_APP_PASSWORD` | [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) — generate one for "BookDrop" |
| `DOWNLOADS_DIR` | Where to store downloaded books (default: `./downloads`) |
| `PORT` | Port to run the server on (default: `3000`) |

---

## First-time Firebase setup

1. Go to [console.firebase.google.com](https://console.firebase.google.com)
2. Create a project (or use an existing one)
3. Go to **Authentication** → **Sign-in method** → enable **Email/Password**
4. Go to **Firestore Database** → **Create database** → choose **Production mode** → pick a region
5. Under **Firestore → Rules**, publish this rule so authenticated users can read/write:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

---

## Setting up an admin user

Admin role must be set manually in Firestore (there is no self-service admin promotion):

1. Register normally through the app
2. Go to Firebase Console → Firestore → `users` collection
3. Find your user document
4. Add a field: `role` = `"admin"` (string)

Admins can see the **Admin Dashboard** which shows all users' downloads and system stats.

---

## Useful PM2 commands (Raspberry Pi)

```bash
pm2 status               # show running processes
pm2 logs bookdrop        # tail live logs
pm2 restart bookdrop     # restart after a code update
pm2 stop bookdrop        # stop the app
```

---

## File size limits

| Limit | Value | Reason |
|---|---|---|
| Amazon Kindle email | 50 MB | Amazon's hard limit |
| Gmail SMTP (practical) | ~17 MB | Gmail's 25 MB total message size / base64 overhead |

Books between 17 MB and 50 MB are automatically compressed with Ghostscript before sending. Books over 50 MB must be transferred to your Kindle via USB.
