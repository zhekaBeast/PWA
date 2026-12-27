const LS_KEY = 'gitnotebook-config';

const $ = (sel) => document.querySelector(sel);

const state = {
  cfg: loadCfg(),
  tree: [],
  topics: [],
  currentTopic: '',
  filterDate: '',
  currentNotePath: null,
};

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
}

function saveCfg(cfg) {
  state.cfg = cfg;
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
  $('#repoLabel').textContent = cfg.owner && cfg.repo ? `${cfg.owner}/${cfg.repo}` : '';
}

function authHeaders() {
  const h = { Accept: 'application/vnd.github+json' };
  if (state.cfg.token) h.Authorization = `Bearer ${state.cfg.token}`;
  return h;
}

function isConfigured() {
  return Boolean(state.cfg.owner && state.cfg.repo && state.cfg.token);
}

function requireConfigured() {
  if (isConfigured()) return true;
  toast('Сначала укажите репозиторий и токен в настройках');
  openSettings();
  return false;
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, {
      ...opts,
      headers: { ...authHeaders(), ...(opts.headers || {}) },
    });
  } catch {
    throw new Error('Нет связи с GitHub API (проверьте настройки и сеть)');
  }
  if (!res.ok) {
    let msg = String(res.status);
    try {
      const j = await res.json();
      if (j.message) msg += ` ${j.message}`;
    } catch {}
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const pad = (n) => String(n).padStart(2, '0');

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatStamp(name) {
  const m = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return `${d}.${mo}.${y} ${h}:${mi}:${s}`;
}

function formatDate(iso) {
  const d = new Date(iso);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2500);
}

function repoPath() {
  return `/repos/${state.cfg.owner}/${state.cfg.repo}`;
}

async function loadTree() {
  const { owner, repo } = state.cfg;
  if (!owner || !repo) return;
  let branch = state.cfg.branch || 'main';
  let data;
  try {
    data = await api(`${repoPath()}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  } catch {
    const info = await api(repoPath());
    branch = info.default_branch;
    saveCfg({ ...state.cfg, branch });
    data = await api(`${repoPath()}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  }
  state.tree = data.tree || [];
  state.topics = state.tree.filter((t) => t.type === 'tree').map((t) => t.path).sort();
  renderTopics();
  renderTopicSelect();
  renderEntries();
}

function renderTopics() {
  const box = $('#topics');
  box.innerHTML = '';
  const items = [{ path: '', label: 'Корень' }, ...state.topics.map((p) => ({ path: p, label: p }))];
  for (const it of items) {
    const btn = document.createElement('button');
    btn.className = 'topic' + (it.path === state.currentTopic ? ' active' : '');
    btn.textContent = it.label;
    btn.onclick = () => selectTopic(it.path);
    box.appendChild(btn);
  }
}

function renderTopicSelect() {
  const sel = $('#topicSelect');
  sel.innerHTML = '';
  const items = [{ path: '', label: 'Корень' }, ...state.topics.map((p) => ({ path: p, label: p }))];
  for (const it of items) {
    const opt = document.createElement('option');
    opt.value = it.path;
    opt.textContent = it.label;
    sel.appendChild(opt);
  }
  sel.value = state.currentTopic;
}

function selectTopic(path) {
  state.currentTopic = path;
  $('#topicSelect').value = path;
  renderTopics();
  renderEntries();
}

function topicEntries() {
  const prefix = state.currentTopic ? state.currentTopic + '/' : '';
  return state.tree
    .filter((t) => t.type === 'blob' && t.path.endsWith('.md') && t.path.startsWith(prefix))
    .filter((t) => !t.path.slice(prefix.length).includes('/'))
    .map((t) => ({ path: t.path, name: t.path.slice(prefix.length) }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

function renderEntries() {
  const list = $('#entries');
  list.innerHTML = '';
  $('#entriesTitle').textContent = state.currentTopic || 'Корень';
  const entries = topicEntries().filter((e) => !state.filterDate || e.name.startsWith(state.filterDate));
  if (!entries.length) {
    list.innerHTML = '<div class="empty">Записей нет</div>';
    return;
  }
  for (const e of entries) {
    const btn = document.createElement('button');
    btn.className = 'entry';
    const stamp = formatStamp(e.name);
    btn.innerHTML = stamp
      ? `<span class="entry-time">${stamp}</span><span class="entry-name">${escapeHtml(e.path)}</span>`
      : `<span class="entry-time">${escapeHtml(e.name)}</span>`;
    btn.onclick = () => openNote(e.path, e.name);
    list.appendChild(btn);
  }
}

async function openNote(path, name) {
  if (!requireConfigured()) return;
  try {
    const data = await api(`${repoPath()}/contents/${encPath(path)}?ref=${encodeURIComponent(state.cfg.branch || 'main')}`);
    const text = b64decode(data.content);
    state.currentNotePath = path;
    $('#modalTitle').textContent = formatStamp(name) || name;
    $('#modalContent').textContent = text;
    $('#historyList').classList.add('hidden');
    $('#historyList').innerHTML = '';
    $('#modal').classList.remove('hidden');
  } catch (e) {
    toast('Ошибка: ' + e.message);
  }
}

async function loadHistory(path, target) {
  if (!requireConfigured()) return;
  try {
    const commits = await api(`${repoPath()}/commits?path=${encodeURIComponent(path)}&per_page=30`);
    target.innerHTML = commits.length
      ? commits.map((c) => `<div class="commit"><div class="commit-msg">${escapeHtml(c.commit.message)}</div><div class="commit-meta">${formatDate(c.commit.author.date)} · ${c.sha.slice(0, 7)}</div></div>`).join('')
      : '<div class="empty">Нет истории</div>';
    target.classList.remove('hidden');
  } catch (e) {
    toast('Ошибка: ' + e.message);
  }
}

async function sendNote() {
  if (!requireConfigured()) return;
  const text = $('#noteText').value.trim();
  if (!text) { toast('Введите текст'); return; }
  const topic = ($('#newTopic').value.trim() || state.currentTopic).replace(/^\/+|\/+$/g, '');
  const now = new Date();
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const path = (topic ? topic + '/' : '') + stamp + '.md';
  const btn = $('#sendBtn');
  btn.disabled = true;
  try {
    await api(`${repoPath()}/contents/${encPath(path)}`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `Запись в «${topic || 'корень'}» ${stamp}`,
        content: b64encode(text),
        branch: state.cfg.branch || 'main',
      }),
    });
    $('#noteText').value = '';
    $('#newTopic').value = '';
    await loadTree();
    selectTopic(topic);
    toast('Запись отправлена');
  } catch (e) {
    toast('Ошибка: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

function openSettings() {
  const c = state.cfg;
  $('#cfgOwner').value = c.owner || '';
  $('#cfgRepo').value = c.repo || '';
  $('#cfgBranch').value = c.branch || 'main';
  $('#cfgToken').value = c.token || '';
  $('#settingsPanel').classList.remove('hidden');
}

function init() {
  saveCfg(state.cfg);

  $('#settingsBtn').onclick = openSettings;
  $('#closeSettings').onclick = () => $('#settingsPanel').classList.add('hidden');
  $('#saveCfg').onclick = async () => {
    const cfg = {
      owner: $('#cfgOwner').value.trim(),
      repo: $('#cfgRepo').value.trim(),
      branch: $('#cfgBranch').value.trim() || 'main',
      token: $('#cfgToken').value.trim(),
    };
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      toast('Заполните владельца, репозиторий и токен');
      return;
    }
    saveCfg(cfg);
    try {
      await loadTree();
      $('#settingsPanel').classList.add('hidden');
      toast('Настройки сохранены');
    } catch (e) {
      toast('Ошибка: ' + e.message);
    }
  };

  $('#topicSelect').onchange = (e) => selectTopic(e.target.value);
  $('#sendBtn').onclick = sendNote;
  $('#noteText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendNote();
  });

  $('#filterDate').onchange = (e) => { state.filterDate = e.target.value; renderEntries(); };
  $('#clearFilter').onclick = () => { state.filterDate = ''; $('#filterDate').value = ''; renderEntries(); };

  $('#modalClose').onclick = () => $('#modal').classList.add('hidden');
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); };
  $('#historyBtn').onclick = () => loadHistory(state.currentNotePath, $('#historyList'));

  if (state.cfg.owner && state.cfg.repo) {
    loadTree().catch((e) => toast('Ошибка: ' + e.message));
  } else {
    openSettings();
  }
}

init();
