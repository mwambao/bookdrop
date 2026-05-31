(async () => {
  const { user, token } = await requireAuth();
  initSidebar(user);

  const profile = await fetch('/api/profile', {
    headers: { Authorization: `Bearer ${token}` },
  }).then(r => r.json()).catch(() => ({}));

  if (profile.role === 'admin') document.getElementById('admin-link').style.display = '';

  document.getElementById('display-name').value = profile.displayName || '';
  document.getElementById('user-email').value = profile.email || user.email || '';
  document.getElementById('kindle-email').value = profile.kindleEmail || '';
  document.getElementById('stat-dl').textContent = profile.stats?.downloaded ?? '—';
  document.getElementById('stat-sent').textContent = profile.stats?.sent ?? '—';
})();

async function saveProfile() {
  const displayName = document.getElementById('display-name').value.trim();
  const kindleEmail = document.getElementById('kindle-email').value.trim();
  const btn = document.getElementById('save-btn');

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Saving…';

  const token = await getToken();
  const res = await fetch('/api/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ displayName, kindleEmail }),
  });

  if (res.ok) {
    showToast('Profile saved', 'success');
    // Update sidebar name
    const nameEl = document.getElementById('sidebar-name');
    if (nameEl) nameEl.textContent = displayName;
  } else {
    const err = await res.json().catch(() => ({}));
    showToast(err.error || 'Save failed', 'error');
  }

  btn.disabled = false;
  btn.textContent = 'Save changes';
}
