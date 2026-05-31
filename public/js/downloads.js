let books = [];

(async () => {
  const { user, token } = await requireAuth();
  initSidebar(user);

  const profile = await fetch('/api/profile', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => ({}));
  if (profile.role === 'admin') document.getElementById('admin-link').style.display = '';

  await loadBooks(token);
})();

async function loadBooks(token) {
  if (!token) token = await getToken();

  const res = await fetch('/api/books', { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) { showToast('Failed to load books', 'error'); return; }

  books = await res.json();
  renderBooks();
}

function renderBooks() {
  const tbody = document.getElementById('books-body');
  if (books.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6"><div class="empty"><div class="empty-icon">📭</div>No downloads yet — go search for a book!</div></td></tr>';
    return;
  }

  tbody.innerHTML = books.map(b => {
    const date = b.downloadedAt ? new Date(b.downloadedAt).toLocaleDateString() : '—';
    const sentDate = b.sentToKindleAt ? new Date(b.sentToKindleAt).toLocaleDateString() : null;
    const oversized = b.fileSizeMB > 17;
    const isSent = b.status === 'sent';

    const statusBadge = isSent
      ? `<span class="badge badge-sent">✓ Sent ${sentDate || ''}</span>`
      : oversized
        ? `<span class="badge badge-warn">⚠ Too large for email (${b.fileSizeMB} MB)</span>`
        : `<span style="color:var(--text-muted);font-size:12px">Downloaded</span>`;

    const tooLarge = b.fileSizeMB > 50;
    const sendBtn = isSent || tooLarge
      ? `<button class="btn btn-outline btn-sm" disabled title="${tooLarge ? 'Exceeds Amazon\'s 50 MB limit' : 'Already sent'}">📨 Send</button>`
      : `<button class="btn btn-outline btn-sm" onclick="sendBook('${b.id}')">📨 Send</button>`;

    return `
      <tr id="row-${b.id}">
        <td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(b.filename)}">${escHtml(b.filename)}</td>
        <td><span class="badge badge-${b.format}">${(b.format || '').toUpperCase()}</span></td>
        <td>${b.fileSizeMB ?? '—'} MB</td>
        <td>${date}</td>
        <td>${statusBadge}</td>
        <td style="display:flex;gap:6px">
          ${sendBtn}
          <button class="btn btn-danger btn-sm" onclick="deleteBook('${b.id}')">🗑 Delete</button>
        </td>
      </tr>
    `;
  }).join('');
}

async function sendBook(id) {
  const token = await getToken();
  const row = document.getElementById(`row-${id}`);
  if (row) row.style.opacity = '0.5';

  const res = await fetch(`/api/books/${id}/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.ok) {
    showToast('Sent to Kindle!', 'success');
    await loadBooks(token);
  } else {
    const err = await res.json().catch(() => ({}));
    showToast(err.error || 'Send failed', 'error');
    if (row) row.style.opacity = '';
  }
}

async function deleteBook(id) {
  if (!confirm('Delete this book and remove its file?')) return;

  const token = await getToken();
  const res = await fetch(`/api/books/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.ok) {
    showToast('Deleted', 'info');
    await loadBooks(token);
  } else {
    showToast('Delete failed', 'error');
  }
}

async function sendAll() {
  const btn = document.getElementById('send-all-btn');
  const status = document.getElementById('action-status');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Sending…';
  status.textContent = '';

  const token = await getToken();
  const res = await fetch('/api/books/send-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.ok) {
    const { results } = await res.json();
    const succeeded = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;
    status.textContent = `Sent ${succeeded} book(s)${failed ? `, ${failed} failed` : ''}.`;
    if (failed > 0) showToast(`${failed} book(s) could not be sent — check Downloads for details`, 'error');
    else showToast(`${succeeded} book(s) sent to Kindle`, 'success');
    await loadBooks(token);
  } else {
    const err = await res.json().catch(() => ({}));
    showToast(err.error || 'Send all failed', 'error');
  }

  btn.disabled = false;
  btn.innerHTML = '📨 Send all to Kindle';
}

function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}
