const APP_VERSION = '1.0.4';
const LS_KEY = 'gitnotebook-config';
const DB_PREFIX = 'gitnotebook-db:';
const FAV_KEY_PREFIX = 'gitnotebook-favorites';
const ALL = '__all__';
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const $ = (sel) => document.querySelector(sel);

const on = (sel, prop, value) => {
  const el = $(sel);
  if (el) el[prop] = value;
};

const state = {
  cfg: loadCfg(),
  db: emptyDb(),
  currentTopic: '',
  filterFrom: '',
  filterTo: '',
  calMonth: startOfMonth(new Date()),
  expanded: new Set(),
  tab: 'topics',
  favorites: new Set(),
  currentNotePath: null,
  syncing: false,
  searchQuery: '',
};

function emptyDb() {
  return { topics: [], notes: {}, queue: [], deleted: [], deletedTopics: [] };
}

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
}

function dbKey() {
  return `${DB_PREFIX}${state.cfg.owner}/${state.cfg.repo}`;
}

function loadDb() {
  try {
    const raw = JSON.parse(localStorage.getItem(dbKey()));
    if (!raw || typeof raw !== 'object') return emptyDb();
    return {
      topics: Array.isArray(raw.topics) ? raw.topics : [],
      notes: raw.notes && typeof raw.notes === 'object' ? raw.notes : {},
      queue: Array.isArray(raw.queue) ? raw.queue : [],
      deleted: Array.isArray(raw.deleted) ? raw.deleted : [],
      deletedTopics: Array.isArray(raw.deletedTopics) ? raw.deletedTopics : [],
    };
  } catch {
    return emptyDb();
  }
}

function saveDb() {
  try {
    localStorage.setItem(dbKey(), JSON.stringify(state.db));
  } catch {
    toast('Не удалось сохранить локальные данные (переполнено хранилище)');
  }
}

function favKey() {
  return `${FAV_KEY_PREFIX}:${state.cfg.owner}/${state.cfg.repo}`;
}

function loadFavorites() {
  try { return new Set(JSON.parse(localStorage.getItem(favKey()) || '[]')); } catch { return new Set(); }
}

function saveFavorites() {
  localStorage.setItem(favKey(), JSON.stringify([...state.favorites]));
}

function saveCfg(cfg) {
  state.cfg = cfg;
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
  $('#repoLabel').textContent = cfg.owner && cfg.repo ? `${cfg.owner}/${cfg.repo}` : '';
  state.favorites = loadFavorites();
  state.db = loadDb();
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
  if (isConfigured()) {
    if (/[^\x21-\x7e]/.test(state.cfg.token)) {
      toast('Токен содержит недопустимые символы — введите его заново в настройках');
      openSettings();
      return false;
    }
    return true;
  }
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
  } catch (e) {
    const err = new Error('Нет связи с GitHub API: ' + (e && e.message ? e.message : 'проверьте сеть'));
    err.network = true;
    throw err;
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

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function rand4() {
  return Math.random().toString(16).slice(2, 6).padEnd(4, '0');
}

function formatStamp(name) {
  const m = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return `${d}.${mo}.${y} ${h}:${mi}:${s}`;
}

function formatStampTs(ts) {
  const [datePart, timePart] = ts.split(' ');
  const [y, m, d] = datePart.split('-');
  return `${d}.${m}.${y} ${timePart.slice(0, 5)}`;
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
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2500);
}

function repoPath() {
  return `/repos/${state.cfg.owner}/${state.cfg.repo}`;
}

function allTopics() {
  const set = new Set(state.db.topics);
  for (const p of Object.keys(state.db.notes)) {
    let t = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    while (t) {
      set.add(t);
      t = t.includes('/') ? t.slice(0, t.lastIndexOf('/')) : '';
    }
  }
  return [...set].sort();
}

function topicOfNote(path) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

function entriesFor(topic) {
  const out = [];
  for (const note of Object.values(state.db.notes)) {
    if (!note.path.endsWith('.md')) continue;
    const name = note.path.split('/').pop();
    if (topic === ALL) {
      out.push({ path: note.path, name, content: note.content });
    } else if (topic === '') {
      if (!note.path.includes('/')) out.push({ path: note.path, name, content: note.content });
    } else if (note.path.startsWith(topic + '/') && !note.path.slice(topic.length + 1).includes('/')) {
      out.push({ path: note.path, name, content: note.content });
    }
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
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

function latestByTopic() {
  const map = new Map();
  for (const note of Object.values(state.db.notes)) {
    if (!note.path.endsWith('.md')) continue;
    const name = note.path.split('/').pop();
    const m = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
    if (!m) continue;
    const ts = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
    let p = topicOfNote(note.path);
    for (;;) {
      if (!map.has(p) || map.get(p) < ts) map.set(p, ts);
      if (!p) break;
      p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    }
  }
  return map;
}

function attachDrop(el, topicPath) {
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.classList.add('drop-target');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('drop-target');
    const notePath = e.dataTransfer.getData('text/plain');
    if (notePath) moveNote(notePath, topicPath);
  });
}

function renderTopics() {
  const box = $('#topics');
  box.innerHTML = '';
  const topics = allTopics();
  if (state.tab === 'topics') {
    const allRow = document.createElement('div');
    allRow.className = 'topic-row';
    const allBtn = document.createElement('button');
    allBtn.className = 'topic' + (state.currentTopic === ALL ? ' active' : '');
    allBtn.textContent = 'Все';
    allBtn.onclick = () => selectTopic(ALL);
    allRow.appendChild(allBtn);
    box.appendChild(allRow);

    const tree = buildTopicTree(topics);
    box.appendChild(renderNode({ name: 'Корень', path: '', children: tree.children }));
  } else if (state.tab === 'list') {
    renderList(box, topics);
  } else if (state.tab === 'recent') {
    renderRecent(box, topics);
  } else {
    renderFavorites(box, topics);
  }
}

function renderNode(node) {
  const wrap = document.createElement('div');
  wrap.className = 'tree-node';
  const row = document.createElement('div');
  row.className = 'topic-row';

  const label = document.createElement('button');
  label.className = 'topic' + (state.currentTopic === node.path ? ' active' : '');
  label.textContent = node.name;
  label.title = node.path || 'Корень';
  label.onclick = () => selectTopic(node.path);
  attachDrop(label, node.path);
  row.appendChild(label);
  wrap.appendChild(row);

  const hasChildren = node.children.length > 0;
  if (hasChildren && state.expanded.has(node.path)) {
    const children = document.createElement('div');
    children.className = 'tree-children';
    for (const c of node.children) children.appendChild(renderNode(c));
    wrap.appendChild(children);
  }
  return wrap;
}

function renderList(box, topics) {
  const items = [{ path: '', label: 'Корень' }, ...topics.map((p) => ({ path: p, label: p }))];
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'topic-row';
    const btn = document.createElement('button');
    btn.className = 'topic' + (state.currentTopic === it.path ? ' active' : '');
    btn.textContent = it.label;
    btn.title = it.label;
    btn.onclick = () => selectTopic(it.path);
    attachDrop(btn, it.path);
    row.appendChild(btn);
    box.appendChild(row);
  }
}

function renderRecent(box, topics) {
  const latest = latestByTopic();
  const items = [{ path: '', label: 'Корень' }, ...topics.map((p) => ({ path: p, label: p }))]
    .filter((it) => latest.has(it.path) || it.path !== '')
    .sort((a, b) => {
      const la = latest.get(a.path) || '';
      const lb = latest.get(b.path) || '';
      if (la && lb) return lb.localeCompare(la);
      if (la) return -1;
      if (lb) return 1;
      return a.label.localeCompare(b.label);
    });
  if (!items.length) {
    box.innerHTML = '<div class="empty">Тем нет</div>';
    return;
  }
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'topic-row';
    const btn = document.createElement('button');
    btn.className = 'topic recent' + (state.currentTopic === it.path ? ' active' : '');
    const ts = latest.get(it.path);
    btn.innerHTML = `<span class="topic-label">${escapeHtml(it.label)}</span><span class="topic-meta">${ts ? escapeHtml(formatStampTs(ts)) : 'нет записей'}</span>`;
    btn.onclick = () => selectTopic(it.path);
    attachDrop(btn, it.path);
    row.appendChild(btn);
    box.appendChild(row);
  }
}

function renderFavorites(box, topics) {
  const items = [{ path: '', label: 'Корень' }, ...topics.map((p) => ({ path: p, label: p }))]
    .filter((it) => state.favorites.has(it.path));
  if (!items.length) {
    box.innerHTML = '<div class="empty">Избранных тем нет</div>';
    return;
  }
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'topic-row';
    const btn = document.createElement('button');
    btn.className = 'topic' + (state.currentTopic === it.path ? ' active' : '');
    btn.textContent = it.label;
    btn.onclick = () => selectTopic(it.path);
    attachDrop(btn, it.path);
    row.appendChild(btn);
    box.appendChild(row);
  }
}

function fillTopicSelect(sel, selected) {
  if (!sel) return;
  sel.innerHTML = '';
  const items = [{ path: '', label: 'Корень' }, ...allTopics().map((p) => ({ path: p, label: p }))];
  for (const it of items) {
    const opt = document.createElement('option');
    opt.value = it.path;
    opt.textContent = it.label;
    sel.appendChild(opt);
  }
  sel.value = items.some((it) => it.path === selected) ? selected : '';
}

function expandTo(path) {
  state.expanded = new Set();
  if (path === ALL) return;
  if (path === '') {
    state.expanded.add('');
    return;
  }
  let cur = '';
  for (const part of path.split('/')) {
    cur = cur ? `${cur}/${part}` : part;
    state.expanded.add(cur);
  }
}

function selectTopic(path) {
  state.currentTopic = path;
  state.filterFrom = '';
  state.filterTo = '';
  expandTo(path);
  renderTopics();
  renderEntries();
}

function entryDate(name) {
  const m = name.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function markedDates() {
  const set = new Set();
  for (const e of entriesFor(state.currentTopic)) {
    const d = entryDate(e.name);
    if (d) set.add(d);
  }
  return set;
}

function filteredEntries() {
  let list = entriesFor(state.currentTopic);
  if (state.filterFrom) {
    const from = state.filterFrom;
    const to = state.filterTo || state.filterFrom;
    list = list.filter((e) => {
      const d = entryDate(e.name);
      return d && d >= from && d <= to;
    });
  }
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((e) => e.content.toLowerCase().includes(q) || e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q));
  }
  return list;
}

function updateHeadButtons() {
  const star = $('#favBtn');
  const delTopic = $('#deleteTopicBtn');
  if (!star || !delTopic) return;
  const isAll = state.currentTopic === ALL;
  star.classList.toggle('hidden', isAll);
  delTopic.classList.toggle('hidden', isAll || state.currentTopic === '');
  const fav = state.favorites.has(state.currentTopic);
  star.textContent = fav ? '★' : '☆';
  star.classList.toggle('active', fav);
  star.title = fav ? 'Убрать из избранных' : 'В избранное';
}

function renderEntries() {
  const list = $('#entries');
  if (!list) return;
  list.innerHTML = '';
  $('#entriesTitle').textContent = state.currentTopic === ALL ? 'Все' : (state.currentTopic || 'Корень');
  updateDateFilterLabel();
  updateHeadButtons();
  renderCalendar();
  const entries = filteredEntries();
  if (!entries.length) {
    list.innerHTML = `<div class="empty">${state.searchQuery.trim() ? 'Ничего не найдено' : 'Записей нет'}</div>`;
    return;
  }
  for (const e of entries) {
    const item = document.createElement('button');
    item.className = 'entry';
    item.draggable = true;
    const stamp = formatStamp(e.name) || e.name;
    const dir = topicOfNote(e.path);
    item.innerHTML = `<span class="entry-head"><span class="entry-time">${escapeHtml(stamp)}</span><span class="entry-topic">${escapeHtml(dir || 'Корень')}</span></span><span class="entry-text"></span>`;
    item.querySelector('.entry-text').textContent = e.content || '…';
    item.onclick = () => openNote(e.path);
    item.addEventListener('dragstart', (ev) => {
      ev.dataTransfer.setData('text/plain', e.path);
      ev.dataTransfer.effectAllowed = 'move';
      item.classList.add('dragging');
    });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
    list.appendChild(item);
  }
}

function updateDateFilterLabel() {
  const btn = $('#dateFilterBtn');
  if (!btn) return;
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
  if (!days) return;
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
  if (!el) return;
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
  if (!cal) return;
  const willShow = show ?? cal.classList.contains('hidden');
  cal.classList.toggle('hidden', !willShow);
  if (willShow) renderCalendar();
}

function openNote(path) {
  const note = state.db.notes[path];
  if (!note) return;
  state.currentNotePath = path;
  const name = path.split('/').pop();
  $('#modalTitle').textContent = formatStamp(name) || name;
  $('#modalPath').textContent = path;
  $('#modalContent').textContent = note.content || '';
  fillTopicSelect($('#moveSelect'), topicOfNote(path));
  $('#modal').classList.remove('hidden');
}

function toggleFavorite() {
  const t = state.currentTopic;
  if (t === ALL) return;
  if (state.favorites.has(t)) state.favorites.delete(t);
  else state.favorites.add(t);
  saveFavorites();
  updateHeadButtons();
  if (state.tab === 'favorites') renderTopics();
}

async function copyNoteText() {
  const note = state.db.notes[state.currentNotePath];
  if (!note) return;
  const text = note.content || $('#modalContent').textContent || '';
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('Текст скопирован');
  } catch {
    toast('Не удалось скопировать');
  }
}

function toggleSearch() {
  const inp = $('#searchInput');
  const btn = $('#searchBtn');
  if (!inp) return;
  const show = inp.classList.contains('hidden');
  inp.classList.toggle('hidden', !show);
  if (btn) btn.classList.toggle('active', show);
  if (show) {
    inp.focus();
  } else {
    inp.value = '';
    state.searchQuery = '';
    renderEntries();
  }
}

function initSwipe() {
  let start = null;
  document.addEventListener('touchstart', (e) => {
    if (!window.matchMedia('(max-width: 720px)').matches || e.touches.length !== 1) {
      start = null;
      return;
    }
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    start = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const modalOpen = ['#modal', '#composer', '#topicModal', '#confirmModal', '#calendar']
      .some((sel) => { const el = $(sel); return el && !el.classList.contains('hidden'); });
    if (modalOpen) return;
    const collapsed = document.body.classList.contains('themes-collapsed');
    if (!collapsed && dx < 0) setThemesCollapsed(true);
    else if (collapsed && dx > 0) setThemesCollapsed(false);
  }, { passive: true });
}

function setThemesCollapsed(collapsed) {
  document.body.classList.toggle('themes-collapsed', collapsed);
  const btn = $('#themesOpen');
  if (btn) btn.classList.toggle('hidden', !collapsed);
}

function updateSyncStatus() {
  const el = $('#syncStatus');
  if (!el) return;
  const n = state.db.queue.length;
  let text = '';
  if (isConfigured()) {
    if (!navigator.onLine) text = n ? `офлайн · ${n}` : 'офлайн';
    else if (state.syncing) text = 'синхронизация…';
    else if (n) text = `в очереди: ${n}`;
    else text = '✓';
  }
  el.textContent = text;
}

function createNote(topic, text) {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  let name = `${stamp}-${rand4()}.md`;
  let path = topic ? `${topic}/${name}` : name;
  while (state.db.notes[path]) {
    name = `${stamp}-${rand4()}.md`;
    path = topic ? `${topic}/${name}` : name;
  }
  state.db.notes[path] = { path, content: text, sha: null };
  state.db.queue.push({ id: uid(), type: 'put', path, content: text, message: `Запись в «${topic || 'корень'}» ${stamp}` });
  saveDb();
  renderAll();
  scheduleSync();
}

function createTopic(parent, name) {
  const path = parent ? `${parent}/${name}` : name;
  if (allTopics().includes(path)) {
    toast('Такая тема уже есть');
    return false;
  }
  state.db.topics.push(path);
  state.db.queue.push({ id: uid(), type: 'put', path: `${path}/.gitkeep`, content: '', message: `Создать тему «${path}»` });
  saveDb();
  renderAll();
  scheduleSync();
  return true;
}

function addTombstone(path) {
  if (!state.db.deleted.includes(path)) state.db.deleted.push(path);
}

function deleteNote(path) {
  const note = state.db.notes[path];
  if (!note) return;
  delete state.db.notes[path];
  addTombstone(path);
  const putIdx = state.db.queue.findIndex((o) => o.type === 'put' && o.path === path && !o._started);
  if (putIdx >= 0) {
    state.db.queue.splice(putIdx, 1);
  } else {
    state.db.queue = state.db.queue.filter((o) => !(o.type === 'move' && (o.from === path || o.to === path) && !o._started));
    state.db.queue.push({ id: uid(), type: 'delete', path });
  }
  saveDb();
  renderAll();
  scheduleSync();
}

function deleteTopic(topic) {
  const paths = Object.keys(state.db.notes).filter((p) => p === topic || p.startsWith(topic + '/'));
  paths.forEach((p) => {
    delete state.db.notes[p];
    addTombstone(p);
  });
  if (!state.db.deletedTopics.includes(topic)) state.db.deletedTopics.push(topic);
  state.db.topics = state.db.topics.filter((t) => t !== topic && !t.startsWith(topic + '/'));
  state.db.queue = state.db.queue.filter((o) => {
    if (o._started) return true;
    if (o.type === 'put' && (o.path === topic || o.path.startsWith(topic + '/'))) return false;
    if (o.type === 'move' && (o.from === topic || o.from.startsWith(topic + '/') || o.to === topic || o.to.startsWith(topic + '/'))) return false;
    return true;
  });
  state.db.queue.push({ id: uid(), type: 'deleteTopic', path: topic });
  saveDb();
  renderAll();
  scheduleSync();
}

function moveNote(notePath, targetTopic) {
  const note = state.db.notes[notePath];
  if (!note) return null;
  const fromDir = topicOfNote(notePath);
  if (fromDir === targetTopic) return null;
  const base = notePath.split('/').pop();
  let newPath = targetTopic ? `${targetTopic}/${base}` : base;
  if (state.db.notes[newPath]) {
    const stem = base.replace(/\.md$/, '');
    newPath = (targetTopic ? targetTopic + '/' : '') + `${stem}-${rand4()}.md`;
  }
  delete state.db.notes[notePath];
  note.path = newPath;
  state.db.notes[newPath] = note;
  addTombstone(notePath);
  const putOp = state.db.queue.find((o) => o.type === 'put' && o.path === notePath && !o._started);
  if (putOp) {
    putOp.path = newPath;
  } else {
    state.db.queue.push({
      id: uid(),
      type: 'move',
      from: notePath,
      to: newPath,
      content: note.content,
      message: `Переместить запись в «${targetTopic || 'корень'}»`,
    });
  }
  saveDb();
  renderAll();
  scheduleSync();
  return newPath;
}

let syncTimer = null;

function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), 300);
}

async function putFile(path, content, message, branch) {
  const body = { message, content: b64encode(content), branch };
  try {
    return await api(`${repoPath()}/contents/${encPath(path)}`, { method: 'PUT', body: JSON.stringify(body) });
  } catch (e) {
    if (e.status !== 422 && e.status !== 409) throw e;
    const existing = await api(`${repoPath()}/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`);
    return await api(`${repoPath()}/contents/${encPath(path)}`, {
      method: 'PUT',
      body: JSON.stringify({ ...body, sha: existing.sha }),
    });
  }
}

async function deleteFile(path, branch) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let sha;
    try {
      const data = await api(`${repoPath()}/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`);
      sha = data.sha;
    } catch (e) {
      if (e.status === 404) return;
      throw e;
    }
    try {
      await api(`${repoPath()}/contents/${encPath(path)}`, {
        method: 'DELETE',
        body: JSON.stringify({ message: `Удалить ${path}`, sha, branch }),
      });
      return;
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
      throw e;
    }
  }
}

async function applyOp(op) {
  const branch = state.cfg.branch || 'main';
  if (op.type === 'put') {
    const res = await putFile(op.path, op.content, op.message, branch);
    const note = state.db.notes[op.path];
    if (note && res && res.content) note.sha = res.content.sha;
  } else if (op.type === 'delete') {
    await deleteFile(op.path, branch);
  } else if (op.type === 'deleteTopic') {
    const tree = await api(`${repoPath()}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const blobs = (tree.tree || []).filter((t) => t.type === 'blob' && (t.path === op.path || t.path.startsWith(op.path + '/')));
    for (const b of blobs) await deleteFile(b.path, branch);
  } else if (op.type === 'move') {
    const res = await putFile(op.to, op.content, op.message, branch);
    await deleteFile(op.from, branch);
    const note = state.db.notes[op.to];
    if (note && res && res.content) note.sha = res.content.sha;
  }
}

async function pullRemote() {
  const branch = state.cfg.branch || 'main';
  const data = await api(`${repoPath()}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  const tree = data.tree || [];
  const remoteMd = new Map(tree.filter((t) => t.type === 'blob' && t.path.endsWith('.md')).map((b) => [b.path, b]));

  // tombstones live until remote stops reporting the deleted path (tree API may lag)
  state.db.deleted = state.db.deleted.filter((p) => remoteMd.has(p));
  state.db.deletedTopics = state.db.deletedTopics.filter((t) => tree.some((x) => x.path === t || x.path.startsWith(t + '/')));
  const deletedSet = new Set(state.db.deleted);
  const isDeletedTopic = (p) => state.db.deletedTopics.some((t) => p === t || p.startsWith(t + '/'));

  const remoteTopics = tree.filter((t) => t.type === 'tree').map((t) => t.path).filter((p) => !isDeletedTopic(p));
  // topics are merged additively: local ones are never dropped just because git hasn't caught up
  const topicSet = new Set(state.db.topics);
  for (const t of remoteTopics) topicSet.add(t);
  state.db.topics = [...topicSet].sort();

  for (const [p, b] of remoteMd) {
    if (deletedSet.has(p) || isDeletedTopic(p)) continue;
    const local = state.db.notes[p];
    if (!local) {
      state.db.notes[p] = { path: p, content: '', sha: b.sha, loading: true };
    } else if (local.sha !== b.sha) {
      local.sha = b.sha;
      local.loading = true;
    }
  }
  saveDb();
  renderAll();
  fetchMissingContents();
}

const fetching = new Set();

async function fetchMissingContents() {
  const branch = state.cfg.branch || 'main';
  const pending = Object.values(state.db.notes).filter((n) => n.loading && !fetching.has(n.path));
  if (!pending.length) return;
  const chunk = pending.slice(0, 4);
  await Promise.all(chunk.map(async (n) => {
    fetching.add(n.path);
    try {
      const data = await api(`${repoPath()}/contents/${encPath(n.path)}?ref=${encodeURIComponent(branch)}`);
      const note = state.db.notes[n.path];
      if (note) {
        note.content = b64decode(data.content);
        note.sha = data.sha;
        note.loading = false;
        saveDb();
      }
    } catch {
      const note = state.db.notes[n.path];
      if (note) note.loading = false;
    } finally {
      fetching.delete(n.path);
    }
  }));
  renderEntries();
  if (state.currentNotePath && state.db.notes[state.currentNotePath] && !$('#modal').classList.contains('hidden')) {
    const note = state.db.notes[state.currentNotePath];
    if (note.content) $('#modalContent').textContent = note.content;
  }
  if (Object.values(state.db.notes).some((n) => n.loading)) fetchMissingContents();
}

async function syncNow() {
  if (!isConfigured()) {
    updateSyncStatus();
    return;
  }
  if (/[^\x21-\x7e]/.test(state.cfg.token)) {
    updateSyncStatus();
    return;
  }
  if (state.syncing) {
    state.syncAgain = true;
    return;
  }
  state.syncing = true;
  updateSyncStatus();
  try {
    while (state.db.queue.length) {
      const op = state.db.queue[0];
      op._started = true;
      await applyOp(op);
      const i = state.db.queue.indexOf(op);
      if (i >= 0) state.db.queue.splice(i, 1);
      saveDb();
      updateSyncStatus();
    }
    await pullRemote();
  } catch (e) {
    if (!e.network) toast('Ошибка синхронизации: ' + friendlyError(e));
  } finally {
    state.syncing = false;
    updateSyncStatus();
    if (state.syncAgain) {
      state.syncAgain = false;
      scheduleSync();
    }
  }
}

let confirmResolve = null;

function confirmDialog(text) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    $('#confirmText').textContent = text;
    $('#confirmModal').classList.remove('hidden');
  });
}

function closeConfirm(result) {
  $('#confirmModal').classList.add('hidden');
  if (confirmResolve) {
    const resolve = confirmResolve;
    confirmResolve = null;
    resolve(result);
  }
}

async function onDeleteTopicClick() {
  const t = state.currentTopic;
  if (t === ALL || t === '') return;
  const count = Object.keys(state.db.notes).filter((p) => p.startsWith(t + '/')).length;
  const ok = await confirmDialog(`Удалить тему «${t}» и все её записи (${count})?`);
  if (!ok) return;
  deleteTopic(t);
  selectTopic('');
  toast('Тема удалена');
}

async function onDeleteNoteClick() {
  const path = state.currentNotePath;
  if (!path) return;
  const ok = await confirmDialog(`Удалить запись «${path.split('/').pop()}»?`);
  if (!ok) return;
  $('#modal').classList.add('hidden');
  state.currentNotePath = null;
  deleteNote(path);
  toast('Запись удалена');
}

function openComposer() {
  if (!requireConfigured()) return;
  fillTopicSelect($('#topicSelect'), state.currentTopic === ALL ? '' : state.currentTopic);
  $('#composer').classList.remove('hidden');
  $('#noteText').focus();
}

function closeComposer() {
  $('#composer').classList.add('hidden');
}

function openTopicModal() {
  if (!requireConfigured()) return;
  fillTopicSelect($('#topicParent'), state.currentTopic === ALL ? '' : state.currentTopic);
  $('#topicModal').classList.remove('hidden');
  $('#topicName').focus();
}

function closeTopicModal() {
  $('#topicModal').classList.add('hidden');
}

function sendNote() {
  if (!requireConfigured()) return;
  const text = $('#noteText').value.trim();
  if (!text) { toast('Введите текст'); return; }
  const topic = $('#topicSelect').value;
  createNote(topic, text);
  $('#noteText').value = '';
  closeComposer();
  selectTopic(topic);
  toast('Запись добавлена');
}

function submitTopic() {
  if (!requireConfigured()) return;
  const parent = $('#topicParent').value;
  const name = $('#topicName').value.trim().replace(/^\/+|\/+$/g, '');
  if (!name) { toast('Введите название темы'); return; }
  const path = parent ? `${parent}/${name}` : name;
  if (!createTopic(parent, name)) return;
  $('#topicName').value = '';
  closeTopicModal();
  selectTopic(path);
  toast('Тема создана');
}

function openSettings() {
  const c = state.cfg;
  $('#cfgOwner').value = c.owner || '';
  $('#cfgRepo').value = c.repo || '';
  $('#cfgBranch').value = c.branch || 'main';
  $('#cfgToken').value = c.token || '';
  $('#settingsModal').classList.remove('hidden');
}

function saveSettingsFromForm(silent) {
  const cfg = {
    owner: $('#cfgOwner').value.trim(),
    repo: $('#cfgRepo').value.trim(),
    branch: $('#cfgBranch').value.trim() || 'main',
    token: $('#cfgToken').value.trim(),
  };
  if (!cfg.owner || !cfg.repo || !cfg.token) return false;
  if (/[^\x21-\x7e]/.test(cfg.token)) {
    if (!silent) toast('Токен содержит недопустимые символы — скопируйте его заново');
    return false;
  }
  saveCfg(cfg);
  renderAll();
  syncNow();
  return true;
}

function closeSettings() {
  if (saveSettingsFromForm(false)) toast('Настройки сохранены');
  $('#settingsModal').classList.add('hidden');
}

function renderAll() {
  renderTopics();
  fillTopicSelect($('#topicSelect'), state.currentTopic === ALL ? '' : state.currentTopic);
  renderEntries();
  updateSyncStatus();
}

function init() {
  saveCfg(state.cfg);
  const ver = $('#appVersion');
  if (ver) ver.textContent = 'v' + APP_VERSION;

  on('#settingsBtn', 'onclick', openSettings);
  on('#closeSettings', 'onclick', closeSettings);
  on('#settingsModal', 'onclick', (e) => { if (e.target.id === 'settingsModal') closeSettings(); });
  ['#cfgOwner', '#cfgRepo', '#cfgBranch', '#cfgToken'].forEach((sel) => {
    const el = $(sel);
    if (el) el.addEventListener('change', () => saveSettingsFromForm(true));
  });

  on('#tabs', 'onclick', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.tab = btn.dataset.tab;
    document.querySelectorAll('#tabs .tab').forEach((t) => t.classList.toggle('active', t === btn));
    renderTopics();
  });

  on('#newTopicBtn', 'onclick', openTopicModal);
  on('#topicClose', 'onclick', closeTopicModal);
  on('#topicCancel', 'onclick', closeTopicModal);
  on('#topicModal', 'onclick', (e) => { if (e.target.id === 'topicModal') closeTopicModal(); });
  on('#createTopicBtn', 'onclick', submitTopic);

  on('#newNoteBtn', 'onclick', openComposer);
  on('#composerClose', 'onclick', closeComposer);
  on('#composerCancel', 'onclick', closeComposer);
  on('#composer', 'onclick', (e) => { if (e.target.id === 'composer') closeComposer(); });
  on('#sendBtn', 'onclick', sendNote);
  const noteText = $('#noteText');
  if (noteText) {
    noteText.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendNote();
    });
  }

  on('#favBtn', 'onclick', toggleFavorite);
  on('#deleteTopicBtn', 'onclick', onDeleteTopicClick);

  on('#dateFilterBtn', 'onclick', (e) => {
    e.stopPropagation();
    toggleCalendar();
  });
  on('#calendar', 'onclick', (e) => e.stopPropagation());
  document.addEventListener('click', () => toggleCalendar(false));
  on('#calPrev', 'onclick', () => {
    state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1);
    renderCalendar();
  });
  on('#calNext', 'onclick', () => {
    state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1);
    renderCalendar();
  });
  on('#calReset', 'onclick', () => {
    state.filterFrom = '';
    state.filterTo = '';
    renderEntries();
  });

  on('#modalClose', 'onclick', () => $('#modal').classList.add('hidden'));
  on('#modal', 'onclick', (e) => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); });
  on('#deleteNoteBtn', 'onclick', onDeleteNoteClick);
  on('#copyNoteBtn', 'onclick', copyNoteText);
  on('#collapseThemes', 'onclick', () => setThemesCollapsed(true));
  on('#themesOpen', 'onclick', () => setThemesCollapsed(false));
  on('#searchBtn', 'onclick', toggleSearch);
  const searchInput = $('#searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      renderEntries();
    });
  }
  initSwipe();
  on('#moveSelect', 'onchange', (e) => {
    const path = state.currentNotePath;
    if (!path) return;
    const newPath = moveNote(path, e.target.value);
    if (newPath) {
      state.currentNotePath = newPath;
      $('#modalPath').textContent = newPath;
      fillTopicSelect($('#moveSelect'), topicOfNote(newPath));
    }
  });

  on('#confirmYes', 'onclick', () => closeConfirm(true));
  on('#confirmNo', 'onclick', () => closeConfirm(false));
  on('#confirmModal', 'onclick', (e) => { if (e.target.id === 'confirmModal') closeConfirm(false); });

  renderAll();

  if (isConfigured()) {
    syncNow();
    window.addEventListener('online', () => { updateSyncStatus(); syncNow(); });
    window.addEventListener('offline', updateSyncStatus);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncNow();
    });
    setInterval(() => syncNow(), 20000);
  } else {
    openSettings();
    toast('Укажите владельца, репозиторий и токен');
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
}

init();
