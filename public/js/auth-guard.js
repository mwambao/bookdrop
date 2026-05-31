// Shared auth utilities — included on every page

let _firebaseApp = null;
let _auth = null;

async function initFirebase() {
  if (_firebaseApp) return { auth: _auth };

  const config = await fetch('/api/config').then(r => r.json());

  // Firebase compat SDK loaded via CDN
  _firebaseApp = firebase.initializeApp(config);
  _auth = firebase.auth();
  return { auth: _auth };
}

// Returns { user, token } or redirects to /login
async function requireAuth() {
  const { auth } = await initFirebase();

  return new Promise(resolve => {
    auth.onAuthStateChanged(async user => {
      if (!user) {
        window.location.href = '/login';
        return;
      }
      const token = await user.getIdToken();
      resolve({ user, token, auth });
    });
  });
}

// Returns fresh token for API calls — always force-refreshes to avoid stale tokens
async function getToken() {
  const { auth } = await initFirebase();
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  return user.getIdToken(true);
}

// Toast notifications
function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// Render sidebar user info & highlight active nav link
function initSidebar(user) {
  const nameEl = document.getElementById('sidebar-name');
  const emailEl = document.getElementById('sidebar-email');
  if (nameEl) nameEl.textContent = user.displayName || user.email;
  if (emailEl) emailEl.textContent = user.email;

  const current = window.location.pathname;
  document.querySelectorAll('.nav-link').forEach(link => {
    const href = link.getAttribute('href');
    if (href === current || (href === '/' && current === '/')) {
      link.classList.add('active');
    }
  });

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      const { auth } = await initFirebase();
      await auth.signOut();
      window.location.href = '/login';
    });
  }
}
