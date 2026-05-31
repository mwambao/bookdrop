let currentUser = null;
let currentToken = null;
let abortController = null;

// SSE icon/class map
const STATUS = {
  searching:          { icon: '⏳', cls: 'searching',   label: 'Searching…' },
  downloading:        { icon: '⬇️', cls: 'downloading', label: 'Downloading…' },
  done:               { icon: '✓',  cls: 'done',        label: 'Done' },
  not_found:          { icon: '✗',  cls: 'not_found',   label: 'Not found' },
  error:              { icon: '✗',  cls: 'error',       label: 'Error' },
  already_downloaded: { icon: '⚠',  cls: 'already',     label: 'Already downloaded' },
};

(async () => {
  const { user, token } = await requireAuth();
  currentUser = user;
  currentToken = token;

  initSidebar(user);

  // Show admin link if needed
  const profile = await fetch('/api/profile', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => ({}));

  if (profile.role === 'admin') {
    document.getElementById('admin-link').style.display = '';
  }
})();

function itemId(title) {
  return 'item-' + title.toLowerCase().replace(/[^a-z0-9]/g, '-');
}

function setItem(title, status, meta = '') {
  const s = STATUS[status] || { icon: '…', cls: 'searching', label: status };
  const id = itemId(title);
  let el = document.getElementById(id);

  if (!el) {
    el = document.createElement('li');
    el.id = id;
    el.className = 'progress-item';
    document.getElementById('progress-list').appendChild(el);
  }

  el.className = `progress-item ${s.cls}`;
  el.innerHTML = `
    <span class="progress-icon">${s.icon}</span>
    <span class="progress-title">${escHtml(title)}</span>
    <span class="progress-meta">${meta || s.label}</span>
  `;
}

async function startSearch() {
  const raw = document.getElementById('titles-input').value.trim();
  if (!raw) return;

  const titles = raw.split(',').map(t => t.trim()).filter(Boolean);
  if (titles.length === 0) return;

  const btn = document.getElementById('search-btn');
  const cancelBtn = document.getElementById('cancel-btn');

  abortController = new AbortController();
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Working…';
  cancelBtn.style.display = '';
  document.getElementById('progress-list').innerHTML = '';
  document.getElementById('done-banner').style.display = 'none';
  document.getElementById('search-status').textContent = `Processing ${titles.length} book(s)…`;

  try {
    currentToken = await getToken();

    const response = await fetch('/api/books/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${currentToken}`,
      },
      body: JSON.stringify({ titles }),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      showToast(err.error || 'Search failed', 'error');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();

      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        const data = JSON.parse(part.slice(6));
        handleEvent(data);
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      showToast('Search cancelled', 'info');
      document.getElementById('search-status').textContent = 'Cancelled';
    } else {
      showToast('Connection error: ' + err.message, 'error');
    }
  } finally {
    abortController = null;
    btn.disabled = false;
    btn.innerHTML = '🔍 Search &amp; Download';
    cancelBtn.style.display = 'none';
    if (document.getElementById('search-status').textContent !== 'Cancelled') {
      document.getElementById('search-status').textContent = '';
      document.getElementById('done-banner').style.display = '';
    }
  }
}

function cancelSearch() {
  if (abortController) {
    abortController.abort();
  }
}

function handleEvent(data) {
  if (data.status === 'complete') return;
  if (!data.title) return;

  switch (data.status) {
    case 'searching':
      setItem(data.title, 'searching');
      break;

    case 'downloading':
      setItem(data.title, 'downloading');
      break;

    case 'done':
      setItem(data.title, 'done',
        `${data.filename} · ${data.fileSizeMB} MB · ${data.format?.toUpperCase()}` +
        (data.oversized ? ' · ⚠ Over 50 MB' : '')
      );
      break;

    case 'not_found':
      setItem(data.title, 'not_found', 'Not found on OceanofPDF');
      break;

    case 'error':
      setItem(data.title, 'error', data.error || 'Download failed');
      break;

    case 'already_downloaded': {
      const date = data.downloadedAt
        ? new Date(data.downloadedAt).toLocaleDateString()
        : 'previously';
      setItem(data.title, 'already_downloaded',
        `Already downloaded on ${date} — ${data.filename}`
      );
      break;
    }
  }
}

function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// Allow Ctrl+Enter to submit
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) startSearch();
});
