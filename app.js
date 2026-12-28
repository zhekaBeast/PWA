const APP_VERSION = '1.0.0';
const LS_KEY = 'gitnotebook-config';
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
  tree: [],
  topics: [],
  currentTopic: '',
  filterFrom: '',
  filterTo: '',
  calMonth: startOfMonth(new Date()),
  collapsed: new Set(),
  tab: 'topics',
  favorites: new Set(),
  currentNotePath: null,
  contentCache: new Map(),
};

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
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
    throw new Error('Нет связи с GitHub API: ' + (e && e.message ? e.message : 'проверьте сеть'));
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
  fillTopicSelect($('#topicSelect'), state.currentTopic === ALL ? '' : state.currentTopic);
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

function latestByTopic() {
  const map = new Map();
  for (const t of state.tree) {
    if (t.type !== 'blob' || !t.path.endsWith('.md')) continue;
    const name = t.path.split('/').pop();
    const m = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
    if (!m) continue;
    const ts = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
    let p = t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : '';
    for (;;) {
      if (!map.has(p) || map.get(p) < ts) map.set(p, ts);
      if (!p) break;
      p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    }
  }
  return map;
}

function renderTopics() {
  const box = $('#topics');
  box.innerHTML = '';
  if (state.tab === 'topics') {
    const allRow = document.createElement('div');
    allRow.className = 'topic-row';
    const allBtn = document.createElement('button');
    allBtn.className = 'topic' + (state.currentTopic === ALL ? ' active' : '');
    allBtn.textContent = 'Все';
    allBtn.onclick = () => selectTopic(ALL);
    allRow.appendChild(allBtn);
    box.appendChild(allRow);

    const tree = buildTopicTree(state.topics);
    box.appendChild(renderNode({ name: 'Корень', path: '', children: tree.children }));
  } else if (state.tab === 'recent') {
    renderRecent(box);
  } else {
    renderFavorites(box);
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

function renderRecent(box) {
  const latest = latestByTopic();
  const items = [{ path: '', label: 'Корень' }, ...state.topics.map((p) => ({ path: p, label: p }))]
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
    row.appendChild(btn);
    box.appendChild(row);
  }
}

function renderFavorites(box) {
  const items = [{ path: '', label: 'Корень' }, ...state.topics.map((p) => ({ path: p, label: p }))]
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
    row.appendChild(btn);
    box.appendChild(row);
  }
}

function fillTopicSelect(sel, selected) {
  sel.innerHTML = '';
  const items = [{ path: '', label: 'Корень' }, ...state.topics.map((p) => ({ path: p, label: p }))];
  for (const it of items) {
    const opt = document.createElement('option');
    opt.value = it.path;
    opt.textContent = it.label;
    sel.appendChild(opt);
  }
  sel.value = items.some((it) => it.path === selected) ? selected : '';
}

function selectTopic(path) {
  state.currentTopic = path;
  state.filterFrom = '';
  state.filterTo = '';
  renderTopics();
  renderEntries();
}

function topicEntries() {
  if (state.currentTopic === ALL) {
    return state.tree
      .filter((t) => t.type === 'blob' && t.path.endsWith('.md'))
      .map((t) => ({ path: t.path, name: t.path.split('/').pop() }))
      .sort((a, b) => b.name.localeCompare(a.name) || b.path.localeCompare(a.path));
  }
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

function updateHeadButtons() {
  const star = $('#favBtn');
  const delTopic = $('#deleteTopicBtn');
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
  list.innerHTML = '';
  $('#entriesTitle').textContent = state.currentTopic === ALL ? 'Все' : (state.currentTopic || 'Корень');
  updateDateFilterLabel();
  updateHeadButtons();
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
    const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
    item.innerHTML = `<span class="entry-head"><span class="entry-time">${escapeHtml(stamp)}</span><span class="entry-topic">${escapeHtml(dir || 'Корень')}</span></span><span class="entry-text">…</span>`;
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
  if (!cal) return;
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

function toggleFavorite() {
  const t = state.currentTopic;
  if (t === ALL) return;
  if (state.favorites.has(t)) state.favorites.delete(t);
  else state.favorites.add(t);
  saveFavorites();
  updateHeadButtons();
  if (state.tab === 'favorites') renderTopics();
}

let mutationQueue = Promise.resolve();

function queueMutation(fn) {
  const p = mutationQueue.then(fn, fn);
  mutationQueue = p.catch(() => {});
  return p;
}

async function deleteFiles(files, message) {
  const branch = state.cfg.branch || 'main';
  for (const f of files) {
    let sha = f.sha;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await api(`${repoPath()}/contents/${encPath(f.path)}`, {
          method: 'DELETE',
          body: JSON.stringify({ message, sha, branch }),
        });
        break;
      } catch (e) {
        if ((e.status === 404 || e.status === 409 || e.status === 422) && attempt < 2) {
          const tree = await api(`${repoPath()}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
          const node = (tree.tree || []).find((t) => t.type === 'blob' && t.path === f.path);
          if (!node) break;
          sha = node.sha;
          continue;
        }
        throw e;
      }
    }
  }
}

function removeFromTree(paths, topicPath) {
  const set = new Set(paths);
  state.tree = state.tree.filter((t) => {
    if (t.type === 'blob') return !set.has(t.path);
    if (topicPath && (t.path === topicPath || t.path.startsWith(topicPath + '/'))) return false;
    return true;
  });
  state.topics = state.tree.filter((t) => t.type === 'tree').map((t) => t.path).sort();
}

async function deleteCurrentTopic() {
  if (!requireConfigured()) return;
  const t = state.currentTopic;
  if (t === ALL || t === '') return;
  const files = state.tree
    .filter((x) => x.type === 'blob' && (x.path === t || x.path.startsWith(t + '/')))
    .map((x) => ({ path: x.path, sha: x.sha }));
  if (!files.length) {
    toast('В теме нет файлов для удаления');
    return;
  }
  const ok = await confirmDialog(`Удалить тему «${t}» и все её записи (${files.length})?`);
  if (!ok) return;
  const paths = files.map((f) => f.path);
  removeFromTree(paths, t);
  state.favorites.delete(t);
  saveFavorites();
  paths.forEach((p) => state.contentCache.delete(p));
  selectTopic('');
  toast('Тема удалена');
  queueMutation(async () => {
    await deleteFiles(files, `Удалить тему «${t}»`);
    await loadTree();
  }).catch((e) => {
    toast('Ошибка: ' + friendlyError(e));
    loadTree().catch(() => {});
  });
}

async function deleteCurrentNote() {
  if (!requireConfigured()) return;
  const path = state.currentNotePath;
  if (!path) return;
  const node = state.tree.find((t) => t.type === 'blob' && t.path === path);
  if (!node) { toast('Файл не найден'); return; }
  const ok = await confirmDialog(`Удалить запись «${path.split('/').pop()}»?`);
  if (!ok) return;
  $('#modal').classList.add('hidden');
  state.currentNotePath = null;
  state.contentCache.delete(path);
  removeFromTree([path]);
  renderTopics();
  renderEntries();
  toast('Запись удалена');
  queueMutation(async () => {
    await deleteFiles([{ path, sha: node.sha }], `Удалить запись ${path}`);
    await loadTree();
  }).catch((e) => {
    toast('Ошибка: ' + friendlyError(e));
    loadTree().catch(() => {});
  });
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

async function createTopic() {
  if (!requireConfigured()) return;
  const parent = $('#topicParent').value;
  const name = $('#topicName').value.trim().replace(/^\/+|\/+$/g, '');
  if (!name) { toast('Введите название темы'); return; }
  const path = parent ? `${parent}/${name}` : name;
  if (state.topics.includes(path)) { toast('Такая тема уже есть'); return; }
  const btn = $('#createTopicBtn');
  btn.disabled = true;
  try {
    await api(`${repoPath()}/contents/${encPath(path + '/.gitkeep')}`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `Создать тему «${path}»`,
        content: b64encode(''),
        branch: state.cfg.branch || 'main',
      }),
    });
    $('#topicName').value = '';
    closeTopicModal();
    await loadTree();
    selectTopic(path);
    toast('Тема создана');
  } catch (e) {
    toast('Ошибка: ' + friendlyError(e));
  } finally {
    btn.disabled = false;
  }
}

async function sendNote() {
  if (!requireConfigured()) return;
  const text = $('#noteText').value.trim();
  if (!text) { toast('Введите текст'); return; }
  const topic = $('#topicSelect').value.replace(/^\/+|\/+$/g, '');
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
  const ver = $('#appVersion');
  if (ver) ver.textContent = 'v' + APP_VERSION;

  on('#settingsBtn', 'onclick', openSettings);
  on('#closeSettings', 'onclick', () => $('#settingsPanel').classList.add('hidden'));
  on('#saveCfg', 'onclick', async () => {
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
    if (/[^\x21-\x7e]/.test(cfg.token)) {
      toast('Токен содержит недопустимые символы — скопируйте его заново');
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
  on('#createTopicBtn', 'onclick', createTopic);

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
  on('#deleteTopicBtn', 'onclick', deleteCurrentTopic);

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
  on('#historyBtn', 'onclick', () => loadHistory(state.currentNotePath, $('#historyList')));
  on('#deleteNoteBtn', 'onclick', deleteCurrentNote);

  on('#confirmYes', 'onclick', () => closeConfirm(true));
  on('#confirmNo', 'onclick', () => closeConfirm(false));
  on('#confirmModal', 'onclick', (e) => { if (e.target.id === 'confirmModal') closeConfirm(false); });

  if (state.cfg.owner && state.cfg.repo && state.cfg.token) {
    loadTree().catch((e) => toast('Ошибка: ' + friendlyError(e)));
  } else {
    openSettings();
    toast('Укажите владельца, репозиторий и токен');
  }
}

init();
