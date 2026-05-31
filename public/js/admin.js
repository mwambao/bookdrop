let allBooks = [];
let allUsers = [];

(async () => {
  const { user, token } = await requireAuth();
  initSidebar(user);

  // Client-side admin guard (server also enforces via 403)
  const profile = await fetch('/api/profile', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => ({}));

  if (profile.role !== 'admin') {
    window.location.href = '/';
    return;
  }

  await Promise.all([loadStats(token), loadBooks(token), loadUsers(token)]);
})();

async function loadStats(token) {
  if (!token) token = await getToken();
  const data = await fetch('/api/admin/stats', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => ({}));

  document.getElementById('stat-books').textContent = data.totalBooks ?? '—';
  document.getElementById('stat-sent').textContent = data.totalSent ?? '—';
  document.getElementById('stat-users').textContent = data.totalUsers ?? '—';
  document.getElementById('stat-storage').textContent =
    data.totalStorageMB != null ? data.totalStorageMB.toFixed(1) : '—';
}

async function loadUsers(token) {
  if (!token) token = await getToken();
  allUsers = await fetch('/api/admin/users', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => []);

  const sel = document.getElementById('filter-user');
  allUsers.forEach(u => {
    const opt = document.createElement('option');
    opt.value = u.id;
    opt.textContent = u.email || u.id;
    sel.appendChild(opt);
  });
}

async function loadBooks(token) {
  if (!token) token = await getToken();

  const params = new URLSearchParams();
  const user = document.getElementById('filter-user')?.value;
  const status = document.getElementById('filter-status')?.value;
  const from = document.getElementById('filter-from')?.value;
  const to = document.getElementById('filter-to')?.value;
  if (user) params.set('user', user);
  if (status) params.set('status', status);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  allBooks = await fetch(`/api/admin/books?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => []);

  renderBooks();
}

function renderBooks() {
  const tbody = document.getElementById('admin-body');
  if (allBooks.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8"><div class="empty"><div class="empty-icon">📭</div>No books found.</div></td></tr>';
    return;
  }

  tbody.innerHTML = allBooks.map(b => {
    const dlDate = b.downloadedAt ? new Date(b.downloadedAt).toLocaleDateString() : '—';
    const sentDate = b.sentToKindleAt ? new Date(b.sentToKindleAt).toLocaleDateString() : '—';
    const statusCls = b.status === 'sent' ? 'badge-sent' : b.status === 'failed' ? 'badge-fail' : '';
    return `
      <tr>
        <td style="font-size:12px;color:var(--text-muted)">${escHtml(b.userEmail)}</td>
        <td>${escHtml(b.title)}</td>
        <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px" title="${escHtml(b.filename)}">${escHtml(b.filename || '—')}</td>
        <td>${b.format ? `<span class="badge badge-${b.format}">${b.format.toUpperCase()}</span>` : '—'}</td>
        <td>${b.fileSizeMB != null ? b.fileSizeMB + ' MB' : '—'}</td>
        <td>${dlDate}</td>
        <td>${sentDate}</td>
        <td><span class="badge ${statusCls}">${b.status}</span></td>
      </tr>
    `;
  }).join('');
}

async function applyFilters() {
  const token = await getToken();
  await loadBooks(token);
}

function clearFilters() {
  document.getElementById('filter-user').value = '';
  document.getElementById('filter-status').value = '';
  document.getElementById('filter-from').value = '';
  document.getElementById('filter-to').value = '';
  applyFilters();
}

function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}
