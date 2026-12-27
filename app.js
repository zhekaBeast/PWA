const LS_KEY = 'gitnotebook-config';
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const $ = (sel) => document.querySelector(sel);

const state = {
  cfg: loadCfg(),
  tree: [],
  topics: [],
  currentTopic: '',
  filterFrom: '',
  filterTo: '',
  calMonth: startOfMonth(new Date()),
  collapsed: new Set(),
  currentNotePath: null,
  contentCache: new Map(),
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
  toast('Сначала укажите владельца, репозиторий и токен в настройках');
  openSettings();
  return false;
}

function friendlyError(e) {
  if (e.status === 401) return 'Неверный токен — проверьте его в настройках';
  if (e.status === 403) return 'Нет доступа: проверьте права токена (Contents: Read and write)';
  if (e.status === 404) return 'Репозиторий или ветка не найдены — проверьте владельца, имя репозитория и ветку';
  return e.message;
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, {
      ...opts,
      headers: { ...authHeaders(), ...(opts.headers || {}) },
    });
  } catch {
    throw new Error('Нет связи с GitHub API (проверьте сеть)');
  }
  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = j.message || ''; } catch {}
    const err = new Error(detail || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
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

function dateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function parseDateRu(ds) {
  const [y, m, d] = ds.split('-');
  return `${d}.${m}.${y}`;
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
  } catch (e) {
    if (e.status !== 404) throw e;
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

function buildTopicTree(paths) {
  const root = { name: '', path: '', children: [] };
  const map = new Map([['', root]]);
  for (const p of paths) {
    let parent = root;
    let parentPath = '';
    for (const part of p.split('/')) {
      const cur = parentPath ? `${parentPath}/${part}` : part;
      if (!map.has(cur)) {
        const node = { name: part, path: cur, children: [] };
        map.set(cur, node);
        parent.children.push(node);
      }
      parent = map.get(cur);
      parentPath = cur;
    }
  }
  return root;
}

function renderTopics() {
  const box = $('#topics');
  box.innerHTML = '';
  const rootRow = document.createElement('div');
  rootRow.className = 'topic-row';
  const rootBtn = document.createElement('button');
  rootBtn.className = 'topic' + (state.currentTopic === '' ? ' active' : '');
  rootBtn.textContent = 'Корень';
  rootBtn.onclick = () => selectTopic('');
  rootRow.appendChild(rootBtn);
  box.appendChild(rootRow);

  const tree = buildTopicTree(state.topics);
  for (const child of tree.children) box.appendChild(renderNode(child));
}

function renderNode(node) {
  const wrap = document.createElement('div');
  wrap.className = 'tree-node';
  const row = document.createElement('div');
  row.className = 'topic-row';

  const label = document.createElement('button');
  label.className = 'topic' + (state.currentTopic === node.path ? ' active' : '');
  label.textContent = node.name;
  label.title = node.path;
  label.onclick = () => selectTopic(node.path);
  row.appendChild(label);

  const hasChildren = node.children.length > 0;
  const collapsed = state.collapsed.has(node.path);
  if (hasChildren) {
    const toggle = document.createElement('button');
    toggle.className = 'toggle';
    toggle.textContent = collapsed ? '▸' : '▾';
    toggle.title = collapsed ? 'Развернуть' : 'Свернуть';
    toggle.onclick = (e) => {
      e.stopPropagation();
      if (collapsed) state.collapsed.delete(node.path);
      else state.collapsed.add(node.path);
      renderTopics();
    };
    row.appendChild(toggle);
  } else {
    const spacer = document.createElement('span');
    spacer.className = 'toggle-spacer';
    row.appendChild(spacer);
  }
  wrap.appendChild(row);

  if (hasChildren && !collapsed) {
    const children = document.createElement('div');
    children.className = 'tree-children';
    for (const c of node.children) children.appendChild(renderNode(c));
    wrap.appendChild(children);
  }
  return wrap;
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
  state.filterFrom = '';
  state.filterTo = '';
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

function entryDate(name) {
  const m = name.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function markedDates() {
  const set = new Set();
  for (const e of topicEntries()) {
    const d = entryDate(e.name);
    if (d) set.add(d);
  }
  return set;
}

function filteredEntries() {
  const all = topicEntries();
  if (!state.filterFrom) return all;
  const from = state.filterFrom;
  const to = state.filterTo || state.filterFrom;
  return all.filter((e) => {
    const d = entryDate(e.name);
    return d && d >= from && d <= to;
  });
}

async function fetchContent(path) {
  if (state.contentCache.has(path)) return state.contentCache.get(path);
  const data = await api(`${repoPath()}/contents/${encPath(path)}?ref=${encodeURIComponent(state.cfg.branch || 'main')}`);
  const text = b64decode(data.content);
  state.contentCache.set(path, text);
  return text;
}

function renderEntries() {
  const list = $('#entries');
  list.innerHTML = '';
  $('#entriesTitle').textContent = state.currentTopic || 'Корень';
  updateDateFilterLabel();
  renderCalendar();
  const entries = filteredEntries();
  if (!entries.length) {
    list.innerHTML = '<div class="empty">Записей нет</div>';
    return;
  }
  for (const e of entries) {
    const item = document.createElement('button');
    item.className = 'entry';
    const stamp = formatStamp(e.name) || e.name;
    item.innerHTML = `<span class="entry-time">${escapeHtml(stamp)}</span><span class="entry-text">…</span>`;
    item.onclick = () => openNote(e.path, e.name);
    list.appendChild(item);
    const textEl = item.querySelector('.entry-text');
    fetchContent(e.path)
      .then((text) => { textEl.textContent = text; })
      .catch(() => { textEl.textContent = '(не удалось загрузить)'; });
  }
}

function updateDateFilterLabel() {
  const btn = $('#dateFilterBtn');
  if (!state.filterFrom) {
    btn.textContent = 'Все дни';
  } else if (!state.filterTo || state.filterTo === state.filterFrom) {
    btn.textContent = parseDateRu(state.filterFrom);
  } else {
    btn.textContent = `${parseDateRu(state.filterFrom)} – ${parseDateRu(state.filterTo)}`;
  }
}

function renderCalendar() {
  const days = $('#calDays');
  const year = state.calMonth.getFullYear();
  const month = state.calMonth.getMonth();
  $('#calTitle').textContent = `${MONTHS[month]} ${year}`;
  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const marked = markedDates();
  const today = dateStr(new Date());
  const from = state.filterFrom;
  const to = state.filterTo || state.filterFrom;

  days.innerHTML = '';
  for (let i = 0; i < startOffset; i++) {
    const el = document.createElement('span');
    el.className = 'cal-day empty';
    days.appendChild(el);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${year}-${pad(month + 1)}-${pad(d)}`;
    const btn = document.createElement('button');
    btn.className = 'cal-day';
    btn.textContent = String(d);
    if (marked.has(ds)) btn.classList.add('has-notes');
    if (ds === today) btn.classList.add('today');
    if (from && ds >= from && ds <= to) btn.classList.add('in-range');
    if (from && (ds === state.filterFrom || ds === state.filterTo)) btn.classList.add('selected');
    btn.onclick = () => onDayClick(ds);
    days.appendChild(btn);
  }
  updateSelectionLabel();
}

function updateSelectionLabel() {
  const el = $('#calSelection');
  if (!state.filterFrom) el.textContent = 'День не выбран';
  else if (!state.filterTo || state.filterTo === state.filterFrom) el.textContent = parseDateRu(state.filterFrom);
  else el.textContent = `${parseDateRu(state.filterFrom)} – ${parseDateRu(state.filterTo)}`;
}

function onDayClick(ds) {
  if (!state.filterFrom || state.filterTo) {
    state.filterFrom = ds;
    state.filterTo = '';
  } else if (ds < state.filterFrom) {
    state.filterTo = state.filterFrom;
    state.filterFrom = ds;
  } else {
    state.filterTo = ds;
  }
  renderEntries();
}

function toggleCalendar(show) {
  const cal = $('#calendar');
  const willShow = show ?? cal.classList.contains('hidden');
  cal.classList.toggle('hidden', !willShow);
  if (willShow) renderCalendar();
}

async function openNote(path, name) {
  if (!requireConfigured()) return;
  try {
    const text = await fetchContent(path);
    state.currentNotePath = path;
    $('#modalTitle').textContent = formatStamp(name) || name;
    $('#modalPath').textContent = path;
    $('#modalContent').textContent = text;
    $('#historyList').classList.add('hidden');
    $('#historyList').innerHTML = '';
    $('#modal').classList.remove('hidden');
  } catch (e) {
    toast('Ошибка: ' + friendlyError(e));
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
    toast('Ошибка: ' + friendlyError(e));
  }
}

function openComposer(focusNewTopic = false) {
  if (!requireConfigured()) return;
  renderTopicSelect();
  $('#topicSelect').value = state.currentTopic;
  $('#composer').classList.remove('hidden');
  if (focusNewTopic) $('#newTopic').focus();
  else $('#noteText').focus();
}

function closeComposer() {
  $('#composer').classList.add('hidden');
}

async function sendNote() {
  if (!requireConfigured()) return;
  const text = $('#noteText').value.trim();
  if (!text) { toast('Введите текст'); return; }
  const topic = ($('#newTopic').value.trim() || $('#topicSelect').value).replace(/^\/+|\/+$/g, '');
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
    closeComposer();
    await loadTree();
    selectTopic(topic);
    toast('Запись отправлена');
  } catch (e) {
    toast('Ошибка: ' + friendlyError(e));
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
      toast('Ошибка: ' + friendlyError(e));
    }
  };

  $('#newNoteBtn').onclick = () => openComposer(false);
  $('#newNoteFromTopics').onclick = () => openComposer(true);
  $('#composerClose').onclick = closeComposer;
  $('#composerCancel').onclick = closeComposer;
  $('#composer').onclick = (e) => { if (e.target.id === 'composer') closeComposer(); };
  $('#sendBtn').onclick = sendNote;
  $('#noteText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendNote();
  });

  $('#dateFilterBtn').onclick = (e) => {
    e.stopPropagation();
    toggleCalendar();
  };
  $('#calendar').onclick = (e) => e.stopPropagation();
  document.addEventListener('click', () => toggleCalendar(false));
  $('#calPrev').onclick = () => {
    state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1);
    renderCalendar();
  };
  $('#calNext').onclick = () => {
    state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1);
    renderCalendar();
  };
  $('#calReset').onclick = () => {
    state.filterFrom = '';
    state.filterTo = '';
    renderEntries();
  };

  $('#modalClose').onclick = () => $('#modal').classList.add('hidden');
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); };
  $('#historyBtn').onclick = () => loadHistory(state.currentNotePath, $('#historyList'));

  if (state.cfg.owner && state.cfg.repo && state.cfg.token) {
    loadTree().catch((e) => toast('Ошибка: ' + friendlyError(e)));
  } else {
    openSettings();
    toast('Укажите владельца, репозиторий и токен');
  }
}

init();
