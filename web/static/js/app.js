/* thornotes — main app */
'use strict';

// ── Theme ──────────────────────────────────────────────────────────────────
// FOUC prevention runs in <head> before paint (see app.html).
// This block handles runtime switching and OS-preference live-updates.
const VALID_THEMES = ['auto', 'light', 'dark', 'catppuccin', 'nord', 'tokyonight', 'solarized'];
const hljsThemeEl = document.getElementById('hljs-theme');
const metaThemeColor = document.getElementById('meta-theme-color');
const hljsHref = (t) => ({
  light: '/static/css/highlight-github.min.css',
  dark: '/static/css/highlight-github-dark.min.css',
  catppuccin: '/static/css/highlight-catppuccin-mocha.min.css',
  nord: '/static/css/highlight-github-dark.min.css',
  tokyonight: '/static/css/highlight-github-dark.min.css',
  solarized: '/static/css/highlight-github.min.css',
})[t] || '/static/css/highlight-github.min.css';
const themeColors = { light: '#f5f5f5', dark: '#252526', catppuccin: '#1e1e2e', nord: '#3b4252', tokyonight: '#16161e', solarized: '#eee8d5' };
function resolveAuto() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applyTheme(name) {
  const resolved = name === 'auto' ? resolveAuto() : name;
  document.documentElement.setAttribute('data-theme', resolved);
  if (hljsThemeEl) hljsThemeEl.href = hljsHref(resolved);
  if (metaThemeColor) metaThemeColor.content = themeColors[resolved] || '';
  if (editor) editor.setTheme(resolved);
  try { localStorage.setItem('theme', name); } catch(e) {}
}
// Live OS-preference switch (only fires when stored theme is 'auto').
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function() {
  let saved; try { saved = localStorage.getItem('theme'); } catch(e) {}
  if (!saved || saved === 'auto') applyTheme('auto');
});

// ── State ──────────────────────────────────────────────────────────────────
let csrfToken = '';
let currentUser = null;
let currentNote = null;      // { id, title, content_hash, disk_path, folder_id, tags }
let currentFolderId = null;  // highlighted folder in the tree
let editor = null;           // CM6 editor instance
let editorPreviewEl = null;  // CM6 preview pane element
let editorPreviewOpen = false;
let editorSplitOpen = false;
let editorPreviewEditOpen = false;
let _previewEditBlocks = []; // [{raw, type}] from marked.lexer — used in preview-edit mode
let saveTimer = null;
let sessionExpired = false;  // set once a 401 proves the login session is dead
let _loadingNote = false;  // suppresses auto-save during editor.setValue()
let loadedFolderIds = new Set(); // tracks which folders have had their notes loaded
let folders = [];            // flat folder list from API
let notesByFolder = {};      // { folderId: [noteListItem] }
let rootNotes = [];          // notes with no folder
let searchResults = null;    // null = not in search mode
let _pendingTablePaste = null; // { from, text, rows } set while paste-convert bar is visible
let journals = [];           // all journals for current user
let journalEntry = null;      // { journalId, journalName, date } while a journal entry is open
let currentFolderViewId = null; // folder ID currently shown in folder view (null = not shown)
let boardViewActive = false;    // board view is the visible main pane
let activePane = 'empty';       // which of #editor-pane's four panes is showing
let paneBeforeBoard = 'empty';  // pane to restore when the board closes
// folderShares tracks which folders have live share links. Keyed by folder ID,
// each value is { share_token, expires_at, last_viewed_at } from the most
// recent GET /api/v1/shares. A folder absent from the map has no share link.
// Populated by refreshFolderSharesFromServer() and consumed by
// syncFolderShareControls() to decide whether to show Share or Unshare.
let folderShares = {};

const AUTO_SAVE_DELAY_MS = 1500;

// ── Init ───────────────────────────────────────────────────────────────────
//
// applyRegistrationConfig reads GET /api/v1/auth/config (unauth) and shapes
// the auth screen accordingly. If the server reports allow_registration=true
// (open instance OR closed-but-empty bootstrap window) we reveal the
// "Create account" link the template hides by default. If the server
// reports false — or the request fails entirely — we fail closed: the
// register form is removed from the DOM, the link stays hidden, and the
// user has no path from the UI to a POST /register that would 404 anyway.
async function applyRegistrationConfig() {
  let allow = false;
  try {
    const cfg = await api('GET', '/api/v1/auth/config');
    allow = !!cfg.allow_registration;
  } catch (_) {
    // Network/permission error reading the config endpoint — fail closed.
    allow = false;
  }
  const wrap = document.getElementById('show-register-wrap');
  const form = document.getElementById('auth-form-register');
  if (allow) {
    if (wrap) wrap.style.display = '';
  } else {
    if (wrap) wrap.remove();
    if (form) form.remove();
  }
}

(async function init() {
  try {
    const me = await api('GET', '/api/v1/auth/me');
    currentUser = me;
    document.getElementById('topbar-username').textContent = me.username;
    const csrf = await api('GET', '/api/v1/csrf');
    csrfToken = csrf.csrf_token;
    await Promise.all([loadFolderTree(), loadJournals()]);
    showApp();
    await resolveDeepLink(window.location.pathname).catch(() => {});
  } catch {
    // The user is unauthenticated. Decide whether the "Create account"
    // affordance should appear BEFORE the auth screen renders so the user
    // never sees a flash of the link on a closed instance.
    await applyRegistrationConfig();
    showAuth();
  }
})();

// ── Auth ───────────────────────────────────────────────────────────────────
function showLogin() {
  document.getElementById('auth-form-login').style.display = '';
  document.getElementById('auth-form-register').style.display = 'none';
  document.getElementById('login-error').textContent = '';
}

function showRegister() {
  document.getElementById('auth-form-login').style.display = 'none';
  document.getElementById('auth-form-register').style.display = '';
  document.getElementById('reg-error').textContent = '';
}

async function login() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  document.getElementById('login-error').textContent = '';
  try {
    const res = await api('POST', '/api/v1/auth/login', { username, password });
    csrfToken = res.csrf_token;
    const me = await api('GET', '/api/v1/auth/me');
    currentUser = me;
    document.getElementById('topbar-username').textContent = me.username;
    await Promise.all([loadFolderTree(), loadJournals()]);
    showApp();
    await resolveDeepLink(window.location.pathname).catch(() => {});
  } catch (e) {
    document.getElementById('login-error').textContent = e.message || 'Login failed';
  }
}

async function register() {
  const username = document.getElementById('reg-username').value.trim();
  const password = document.getElementById('reg-password').value;
  document.getElementById('reg-error').textContent = '';
  try {
    await api('POST', '/api/v1/auth/register', { username, password });
    document.getElementById('login-username').value = username;
    document.getElementById('login-password').value = password;
    showLogin();
    await login();
  } catch (e) {
    document.getElementById('reg-error').textContent = e.message || 'Registration failed';
  }
}

async function logout() {
  await api('POST', '/api/v1/auth/logout').catch(() => {});
  location.reload();
}

function showAuth() {
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('app-screen').style.display = 'none';
}

function showApp() {
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('app-screen').style.display = 'flex';
  let saved; try { saved = localStorage.getItem('theme'); } catch(e) {}
  const sel = document.getElementById('theme-select');
  if (sel) sel.value = VALID_THEMES.indexOf(saved) !== -1 ? saved : 'auto';
  applyTheme(sel ? sel.value : 'auto');
  // Load auto-collapse setting
  const acToggle = document.getElementById('auto-collapse-toggle');
  if (acToggle) acToggle.checked = localStorage.getItem('autoCollapse') !== 'false';
  restoreSidebarCollapse();
  connectEventSource();
  // The board pane can already be active from a restored localStorage choice
  // made while the page was signed out (initBoardView runs at script load, so
  // its first fetch got a 401). Now that the session exists, fetch it.
  if (boardViewActive) loadBoardView();
}

// ── Sidebar toggle ─────────────────────────────────────────────────────────
// toggleSidebar handles the mobile hamburger in the topbar — it opens or
// closes the off-canvas drawer. Desktop collapse is driven by a separate
// button in the sidebar footer (toggleSidebarCollapse) so the toggle stays
// reachable even when the sidebar is in its rail state.
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const isOpen = sidebar.classList.contains('mobile-open');
  sidebar.classList.toggle('mobile-open', !isOpen);
  overlay.classList.toggle('active', !isOpen);
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('mobile-open');
  document.getElementById('sidebar-overlay').classList.remove('active');
}

function isMobile() {
  return window.matchMedia('(max-width: 640px)').matches;
}

// toggleSidebarCollapse flips the rail-collapsed state on desktop and
// persists it in localStorage so the choice sticks across sessions. The
// button stays visible in both states because the collapsed sidebar retains
// a thin rail just wide enough to show it.
function toggleSidebarCollapse() {
  if (isMobile()) return;
  const sidebar = document.getElementById('sidebar');
  const willCollapse = !sidebar.classList.contains('collapsed');
  sidebar.classList.toggle('collapsed', willCollapse);
  try { localStorage.setItem('sidebarCollapsed', willCollapse ? 'true' : 'false'); } catch (e) {}
  syncSidebarCollapseBtn();
}

// syncSidebarCollapseBtn updates the chevron + aria/title on the footer
// toggle so it reflects the current collapsed/expanded state.
function syncSidebarCollapseBtn() {
  const btn = document.getElementById('sidebar-collapse-btn');
  if (!btn) return;
  const collapsed = document.getElementById('sidebar').classList.contains('collapsed');
  const chevron = btn.querySelector('.chevron');
  if (chevron) chevron.innerHTML = collapsed ? '&raquo;' : '&laquo;';
  btn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
  btn.setAttribute('title', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
}

// Restore the saved desktop-collapsed state on app load. Called from showApp()
// once the sidebar element is actually displayed.
function restoreSidebarCollapse() {
  if (isMobile()) return;
  let saved = null;
  try { saved = localStorage.getItem('sidebarCollapsed'); } catch (e) {}
  if (saved === 'true') {
    document.getElementById('sidebar').classList.add('collapsed');
  }
  syncSidebarCollapseBtn();
}

// ── Disk-change SSE ────────────────────────────────────────────────────────
let _sse = null;
let _sseReconnectTimer = null;

function connectEventSource() {
  if (_sse) return; // already connected
  _sse = new EventSource('/api/v1/events', { withCredentials: true });

  _sse.addEventListener('notes_changed', async () => {
    // Reload the folder tree so counts and note titles stay fresh.
    await loadFolderTree().catch(() => {});
    // If the currently open note was changed on disk, reload its content.
    if (currentNote) {
      try {
        const fresh = await api('GET', `/api/v1/notes/${currentNote.id}`);
        if (fresh.content_hash !== currentNote.content_hash) {
          // Only overwrite if the user has no unsaved edits (save status is 'saved').
          const saveStatus = document.getElementById('save-status');
          if (saveStatus && saveStatus.classList.contains('saved')) {
            currentNote = fresh;
            if (editor) { _loadingNote = true; editor.setValue(fresh.content); _loadingNote = false; }
            document.getElementById('note-title').value = fresh.title;
            document.getElementById('note-tags').value = (fresh.tags || []).join(', ');
            document.getElementById('note-stats').textContent = noteStats(fresh.content);
          }
        }
      } catch { /* note may have been deleted */ }
    }
  });

  _sse.addEventListener('kanban_changed', () => {
    if (boardViewActive) loadBoardView();
  });

  _sse.onerror = () => {
    _sse.close();
    _sse = null;
    // Reconnect with exponential backoff (5s, then browser handles further retries).
    clearTimeout(_sseReconnectTimer);
    _sseReconnectTimer = setTimeout(connectEventSource, 5000);
  };
}

// ── Folder tree ────────────────────────────────────────────────────────────
async function loadFolderTree() {
  [folders, rootNotes] = await Promise.all([
    api('GET', '/api/v1/folders'),
    api('GET', '/api/v1/notes/root'),
  ]);
  renderTree();
}

async function loadFolderNotes(folderId) {
  if (loadedFolderIds.has(folderId)) return;
  const items = await api('GET', `/api/v1/folders/${folderId}/notes`).catch(() => []);
  notesByFolder[folderId] = items || [];
  loadedFolderIds.add(folderId);
  renderTree();
}

function renderTree() {
  const tree = document.getElementById('tree');
  if (searchResults !== null) {
    renderSearchResults();
    return;
  }

  const roots = folders.filter(f => !f.parent_id);
  let html = '';

  function renderFolder(f, depth = 0) {
    const indent = depth * 8;
    const expanded = loadedFolderIds.has(f.id);
    const icon = expanded ? '▾' : '▸';
    const notes = notesByFolder[f.id] || [];
    const children = folders.filter(c => c.parent_id === f.id);

    const folderActive = currentFolderId === f.id ? ' active' : '';
    html += `<div class="tree-folder" data-folder-id="${f.id}">`;
    html += `<div class="tree-folder-label${folderActive}" style="padding-left:${8 + indent}px" data-action="select-folder" data-folder-id="${f.id}" draggable="true">`;
    html += `<span class="icon">${icon}</span>${esc(f.name)}`;
    html += `</div>`;

    if (expanded) {
      html += `<div class="tree-notes">`;
      for (const n of notes) {
        const active = currentNote && currentNote.id === n.id ? ' active' : '';
        html += `<div class="tree-note${active}" style="padding-left:${20 + indent}px" data-action="open-note" data-note-id="${n.id}" title="${esc(n.title)}" draggable="true">${esc(n.title)}</div>`;
      }
      for (const child of children) {
        renderFolder(child, depth + 1);
      }
      html += `</div>`;
    }

    html += `</div>`;
  }

  for (const f of roots) renderFolder(f);

  // Root notes.
  if (rootNotes.length > 0) {
    html += `<div class="tree-unsorted drop-root">Root</div>`;
    for (const n of rootNotes) {
      const active = currentNote && currentNote.id === n.id ? ' active' : '';
      html += `<div class="tree-note${active}" style="padding-left:12px" data-action="open-note" data-note-id="${n.id}" title="${esc(n.title)}" draggable="true">${esc(n.title)}</div>`;
    }
  } else {
    // No root notes yet — invisible until a drag starts.
    html += `<div class="tree-root-drop drop-root">Root</div>`;
  }

  tree.innerHTML = html;
}

async function selectFolder(folderId) {
  currentNote = null;
  currentFolderId = folderId;
  if (loadedFolderIds.has(folderId)) {
    loadedFolderIds.delete(folderId);
    renderTree();
  } else {
    await loadFolderNotes(folderId);
  }
  showFolderView(folderId);
}

// ── Drag-and-drop tree ─────────────────────────────────────────────────────
let _dndPayload = null; // { type: 'note'|'folder', id: number }

(function initTreeDnd() {
  const treeEl = document.getElementById('tree');

  treeEl.addEventListener('dragstart', function(e) {
    const noteEl = e.target.closest('[data-note-id]');
    const folderEl = e.target.closest('[data-folder-id][draggable]');
    if (noteEl) {
      _dndPayload = { type: 'note', id: parseInt(noteEl.dataset.noteId) };
    } else if (folderEl) {
      _dndPayload = { type: 'folder', id: parseInt(folderEl.dataset.folderId) };
    } else {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // required for Firefox
    e.target.classList.add('dnd-dragging');
    treeEl.classList.add('dnd-active');
  });

  treeEl.addEventListener('dragend', function(e) {
    _dndPayload = null;
    treeEl.classList.remove('dnd-active');
    treeEl.querySelectorAll('.dnd-dragging').forEach(el => el.classList.remove('dnd-dragging'));
    treeEl.querySelectorAll('.dnd-over').forEach(el => el.classList.remove('dnd-over'));
  });

  treeEl.addEventListener('dragover', function(e) {
    if (!_dndPayload) return;
    const target = e.target.closest('.tree-folder-label, .drop-root');
    if (!target) return;
    // Can't drop a folder onto its own label.
    if (_dndPayload.type === 'folder' && target.dataset.folderId === String(_dndPayload.id)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    treeEl.querySelectorAll('.dnd-over').forEach(el => el.classList.remove('dnd-over'));
    target.classList.add('dnd-over');
  });

  treeEl.addEventListener('drop', async function(e) {
    e.preventDefault();
    treeEl.querySelectorAll('.dnd-over').forEach(el => el.classList.remove('dnd-over'));
    if (!_dndPayload) return;

    const folderLabel = e.target.closest('.tree-folder-label');
    const rootTarget = e.target.closest('.drop-root');
    if (!folderLabel && !rootTarget) return;

    // Determine destination: folder ID or null (root).
    let destFolderId = null;
    if (folderLabel) {
      const id = parseInt(folderLabel.dataset.folderId);
      if (_dndPayload.type === 'folder' && id === _dndPayload.id) return;
      destFolderId = id;
    }

    const payload = _dndPayload;
    _dndPayload = null;

    try {
      if (payload.type === 'note') {
        await api('PATCH', `/api/v1/notes/${payload.id}/move`, { folder_id: destFolderId });
      } else {
        await api('PATCH', `/api/v1/folders/${payload.id}/move`, { parent_id: destFolderId });
      }
    } catch (err) {
      showNotification(err.message || 'Move failed', true);
      return;
    }

    // Reload tree, preserving which folders were expanded.
    const wasExpanded = new Set(loadedFolderIds);
    notesByFolder = {};
    loadedFolderIds = new Set();
    [folders, rootNotes] = await Promise.all([
      api('GET', '/api/v1/folders'),
      api('GET', '/api/v1/notes/root'),
    ]);
    await Promise.all([...wasExpanded].map(async id => {
      if (folders.find(f => f.id === id)) {
        const items = await api('GET', `/api/v1/folders/${id}/notes`).catch(() => []);
        notesByFolder[id] = items || [];
        loadedFolderIds.add(id);
      }
    }));
    renderTree();
  });
})();

// ── Search ─────────────────────────────────────────────────────────────────
let searchDebounce = null;

function onSearch(q) {
  clearTimeout(searchDebounce);
  if (!q) {
    searchResults = null;
    renderTree();
    return;
  }
  searchDebounce = setTimeout(async () => {
    try {
      searchResults = await api('GET', `/api/v1/notes?q=${encodeURIComponent(q)}`);
      renderTree();
    } catch { /* ignore */ }
  }, 300);
}

function renderSearchResults() {
  const tree = document.getElementById('tree');
  if (!searchResults || searchResults.length === 0) {
    tree.innerHTML = '<div style="padding:12px; font-size:12px; color:#aaa;">No results</div>';
    return;
  }
  let html = '';
  for (const r of searchResults) {
    const active = currentNote && currentNote.id === r.note_id ? ' active' : '';
    html += `<div class="tree-note${active}" data-action="open-note" data-note-id="${r.note_id}" title="${esc(r.title)}">${esc(r.title)}</div>`;
    if (r.snippet) {
      html += `<div style="padding:2px 16px 6px; font-size:11px; color:#888; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(r.snippet)}</div>`;
    }
  }
  tree.innerHTML = html;
}

// ── Deep linking ───────────────────────────────────────────────────────────
function folderAncestorPath(folderId) {
  const segments = [];
  let id = folderId;
  while (id != null) {
    const f = folders.find(f => f.id === id);
    if (!f) break;
    segments.unshift(encodeURIComponent(f.name));
    id = f.parent_id;
  }
  return segments.join('/');
}

function noteDeepLink(note) {
  if (!note.slug) return '/?note=' + note.id;
  const parts = [];
  if (note.folder_id != null) {
    const fp = folderAncestorPath(note.folder_id);
    if (fp) parts.push(fp);
  }
  parts.push(encodeURIComponent(note.slug));
  return '/' + parts.join('/');
}

async function resolveDeepLink(pathname) {
  if (!pathname || pathname === '/') return;
  const segments = pathname.split('/').filter(Boolean).map(s => decodeURIComponent(s));
  if (segments.length === 0) return;

  const noteSlug = segments[segments.length - 1];
  const folderNames = segments.slice(0, -1);

  // Walk folder tree to find target folder.
  let targetFolderId = null;
  if (folderNames.length > 0) {
    let current = folders.find(f => !f.parent_id && f.name === folderNames[0]);
    if (!current) return;
    for (let i = 1; i < folderNames.length; i++) {
      current = folders.find(f => f.parent_id === current.id && f.name === folderNames[i]);
      if (!current) return;
    }
    targetFolderId = current.id;
  }

  // Ensure notes are loaded for that folder, then find by slug.
  if (targetFolderId != null) {
    await ensureFolderLoaded(targetFolderId);
    const match = (notesByFolder[targetFolderId] || []).find(n => n.slug === noteSlug);
    if (match) await openNote(match.id, { historyMode: 'replace' });
  } else {
    const match = rootNotes.find(n => n.slug === noteSlug);
    if (match) await openNote(match.id, { historyMode: 'replace' });
  }
}

// ── Main pane ──────────────────────────────────────────────────────────────
// #editor-pane stacks four sibling panes (empty state, folder view, board,
// note editor) in a column flex container, so exactly one may be visible —
// two of them displayed halves the pane. Every visibility change goes through
// applyMainPane; main-pane.js owns which pane and what each pane's display is.
function applyMainPane(pane) {
  const vis = paneVisibility(pane);
  const setDisplay = (id, display) => {
    const el = document.getElementById(id);
    if (el) el.style.display = display;
  };
  setDisplay('empty-state', vis.empty);
  setDisplay('folder-view', vis.folder);
  setDisplay('editor-container', vis.note);
  const boardView = document.getElementById('board-view');
  if (boardView) boardView.classList.toggle('active', vis.board);

  activePane = pane;
  boardViewActive = vis.board;
  const btn = document.getElementById('board-toggle-btn');
  if (btn) {
    btn.setAttribute('aria-pressed', vis.board ? 'true' : 'false');
    btn.classList.toggle('active', vis.board);
  }
  try { localStorage.setItem('boardViewActive', vis.board ? 'true' : 'false'); } catch (e) {}
}

// ── Note ops ───────────────────────────────────────────────────────────────
async function openNote(noteInput, { historyMode = 'push', isNew = false } = {}) {
  const note = (noteInput && typeof noteInput === 'object') ? noteInput : await api('GET', `/api/v1/notes/${noteInput}`);
  if (!note._journal) resetJournalEditorMode();
  currentNote = note;
  if (isMobile()) closeSidebar();

  currentFolderId = null;
  currentFolderViewId = null;
  // One pane at a time: opening a note also closes the board or folder view
  // that was showing — the note replaces it rather than splitting the pane.
  applyMainPane('note');
  const container = document.getElementById('editor-container');

  document.getElementById('note-title').value = note.title;
  document.getElementById('note-tags').value = (note.tags || []).join(', ');
  document.getElementById('note-path').textContent = note.disk_path;
  document.getElementById('note-stats').textContent = noteStats(note.content);
  setSaveStatus('saved');
  syncShareControls();

  if (!note._journal) loadLinksPanel();

  if (!editor) {
    const editorArea = document.getElementById('editor-area');
    editorArea.innerHTML = '';

    // Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'cm6-toolbar';
    toolbar.innerHTML =
      '<button data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>' +
      '<button data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>' +
      '<button data-cmd="strikethrough" title="Strikethrough"><s>S</s></button>' +
      '<button data-cmd="underline" title="Underline"><u>U</u></button>' +
      '<button data-cmd="inlineCode" title="Inline code"><code>`</code></button>' +
      '<button data-cmd="heading" title="Heading">H#</button>' +
      '<span class="cm6-sep"></span>' +
      '<button data-cmd="quote" title="Blockquote">Quote</button>' +
      '<button data-cmd="unorderedList" title="Bullet list">• List</button>' +
      '<button data-cmd="orderedList" title="Numbered list">1. List</button>' +
      '<button data-cmd="taskList" title="Task list item">[ ] Task</button>' +
      '<span class="cm6-sep"></span>' +
      '<button data-cmd="link" title="Insert link">Link</button>' +
      '<button data-cmd="table" title="Insert table" id="cm6-table-btn">Table</button>' +
      '<button data-cmd="formatTable" title="Format table columns">Fmt</button>' +
      '<span class="cm6-sep"></span>' +
      '<button data-cmd="lineNumbers" title="Toggle line numbers" id="cm6-linenumbers-btn">Ln#</button>' +
      '<button data-cmd="links" title="Toggle links panel" id="cm6-links-btn">Links</button>' +
      '<span class="cm6-sep"></span>' +
      '<button data-cmd="undo" title="Undo">Undo</button>' +
      '<button data-cmd="redo" title="Redo">Redo</button>';
    editorArea.appendChild(toolbar);

    // Table paste conversion bar (hidden until tabular content is detected)
    const pasteBar = document.createElement('div');
    pasteBar.id = 'table-paste-bar';
    pasteBar.className = 'table-paste-bar';
    pasteBar.setAttribute('role', 'status');
    pasteBar.setAttribute('aria-live', 'polite');
    pasteBar.innerHTML =
      '<span class="tpb-info"></span>' +
      '<button class="tpb-convert" id="table-paste-convert-btn">Convert to Markdown table</button>' +
      '<button class="tpb-dismiss" id="table-paste-dismiss-btn" aria-label="Dismiss">\u00d7</button>';
    editorArea.appendChild(pasteBar);

    // Lint panel (hidden until toggled)
    const lintPanel = document.createElement('div');
    lintPanel.id = 'lint-panel';
    lintPanel.className = 'lint-panel';
    editorArea.appendChild(lintPanel);

    // Links + backlinks panel (hidden until toggled)
    const linksPanel = document.createElement('div');
    linksPanel.id = 'links-panel';
    linksPanel.className = 'links-panel';
    linksPanel.setAttribute('role', 'region');
    linksPanel.setAttribute('aria-label', 'Links and backlinks');
    linksPanel.innerHTML =
      '<div class="links-graph" id="links-graph">' +
        '<canvas class="links-graph-canvas" id="links-graph-canvas" aria-hidden="true"></canvas>' +
        '<div class="links-graph-caption" id="links-graph-caption" tabindex="-1"></div>' +
      '</div>' +
      '<div class="links-section"><div class="links-section-title">Outbound links</div><ul class="links-list" id="links-outbound"></ul></div>' +
      '<div class="links-section"><div class="links-section-title">Backlinks</div><ul class="links-list" id="links-backlinks"></ul></div>';
    editorArea.appendChild(linksPanel);

    // Editor + preview wrapper
    const wrap = document.createElement('div');
    wrap.className = 'cm6-wrap';
    editorArea.appendChild(wrap);

    // CM6 mount point
    const mount = document.createElement('div');
    mount.className = 'cm6-mount';
    wrap.appendChild(mount);

    // Preview pane
    editorPreviewEl = document.createElement('div');
    editorPreviewEl.className = 'cm6-preview markdown-body';
    editorPreviewEl.style.display = 'none';
    wrap.appendChild(editorPreviewEl);

    // Intercept wikilink clicks + preview-edit block clicks in the preview pane.
    editorPreviewEl.addEventListener('click', function(e) {
      const a = e.target.closest('a.wikilink[data-note-id]');
      if (a) {
        e.preventDefault();
        const id = parseInt(a.dataset.noteId);
        if (id) openNote(id);
        return;
      }
      const cb = e.target.closest('input[type="checkbox"]');
      if (cb) {
        e.preventDefault();
        const allCbs = Array.from(editorPreviewEl.querySelectorAll('input[type="checkbox"]'));
        const idx = allCbs.indexOf(cb);
        if (idx === -1) return;
        const md = editor.getValue();
        let count = 0;
        const newMd = md.replace(/^([ \t]*[-*+] )(\[[ xX]\])/gm, function(match, prefix, box) {
          if (count++ === idx) return prefix + (/[xX]/.test(box) ? '[ ]' : '[x]');
          return match;
        });
        if (newMd !== md) editor.setValue(newMd);
        return;
      }
      if (!editorPreviewEditOpen) return;
      const block = e.target.closest('.pe-block[data-pe-idx]');
      if (!block) return;
      openPreviewEditInlineEditor(block, +block.dataset.peIdx);
    });

    editor = CM6.createEditor(mount, {
      onChange: onEditorChange,
      theme: document.documentElement.getAttribute('data-theme') || 'light',
    });

    toolbar.addEventListener('click', function(e) {
      const btn = e.target.closest('[data-cmd]');
      if (!btn) return;
      const cmd = btn.dataset.cmd;
      if (cmd === 'lineNumbers') {
        toggleLineNumbers();
      } else if (cmd === 'table') {
        handleTableBtn(e, btn);
      } else if (cmd === 'formatTable') {
        formatTableAtCursor();
      } else if (cmd === 'links') {
        toggleLinksPanel();
      } else if (CM6.commands[cmd]) {
        CM6.commands[cmd](editor);
      }
    });

    // Paste bar actions
    document.getElementById('table-paste-convert-btn').addEventListener('click', convertPasteToTable);
    document.getElementById('table-paste-dismiss-btn').addEventListener('click', hideTablePasteBar);

    // Paste detection — fires before CM6 processes the paste so we can measure
    // where the insertion will land, then show the bar after CM6 is done.
    mount.addEventListener('paste', function(e) {
      if (!editor) return;
      const text = (e.clipboardData || window.clipboardData || {}).getData('text/plain') || '';
      const rows = parseTabularText(text);
      if (!rows) return;
      const from = editor._view.state.selection.main.from;
      // CM6 normalises \r\n → \n; pre-normalise so we can compute the end offset.
      const normalised = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      _pendingTablePaste = { from, text: normalised, rows };
      requestAnimationFrame(function() {
        const bar = document.getElementById('table-paste-bar');
        if (!bar) return;
        bar.querySelector('.tpb-info').textContent =
          'Pasted ' + rows.length + ' row' + (rows.length !== 1 ? 's' : '') +
          ' \u00d7 ' + rows[0].length + ' columns \u2014 convert to Markdown table?';
        bar.style.display = 'flex';
      });
    });

    // Editor context menu (right-click).
    mount.addEventListener('contextmenu', function(e) {
      if (!editor) return;
      e.preventDefault();
      const menu = document.getElementById('editor-ctx-menu');
      const sel = editor._view.state.selection.main;
      const hasSelection = !sel.empty;
      // Show formatting actions only when text is selected; always show table actions
      menu.querySelectorAll('[data-editor-ctx-action="bold"],[data-editor-ctx-action="italic"],[data-editor-ctx-action="quote"],[data-editor-ctx-action="unorderedList"],[data-editor-ctx-action="link"],[data-editor-ctx-action="to-table"]')
        .forEach(btn => { btn.style.display = hasSelection ? '' : 'none'; });
      const mw = 180, mh = menu.querySelectorAll('button:not([style*="none"])').length * 36 + 16;
      menu.style.left = Math.min(e.clientX, window.innerWidth - mw) + 'px';
      menu.style.top  = Math.min(e.clientY, window.innerHeight - mh) + 'px';
      menu.style.display = 'block';
    });

    // Restore line numbers preference on first editor init.
    applyLineNumbers();
  }

  _loadingNote = true;
  editor.setValue(note.content);
  _loadingNote = false;
  editor.scrollToTop();
  if (editorPreviewEl) editorPreviewEl.scrollTop = 0;
  applyNoteOpenView(isNew);

  // Update URL to reflect the open note. A journal entry has no note id, so
  // it leaves the URL alone.
  if (!note._journal) {
    const deepLink = noteDeepLink(note);
    if (historyMode === 'push') {
      history.pushState({ noteId: note.id }, '', deepLink);
    } else if (historyMode === 'replace') {
      history.replaceState({ noteId: note.id }, '', deepLink);
    }
  }
  document.title = note.title + ' \u2014 thornotes';

  renderTree(); // refresh active state
}

// ── Wiki-links ─────────────────────────────────────────────────────────────
// Build a map of lowercased note title → note ID from all loaded notes.
function buildNoteTitleMap() {
  const map = {};
  for (const n of rootNotes) map[n.title.toLowerCase()] = n.id;
  for (const fid of Object.keys(notesByFolder)) {
    for (const n of notesByFolder[fid]) map[n.title.toLowerCase()] = n.id;
  }
  return map;
}

// Sanitize HTML produced from markdown before it ever reaches innerHTML.
// Defense-in-depth against stored XSS: even though CSP blocks inline event
// handlers, a malicious note (e.g. injected via a compromised API token or
// imported zip) could otherwise smuggle DOM-clobbering payloads or links
// with javascript: hrefs that some browser quirks still execute.
function renderMarkdownSafe(markdown) {
  return DOMPurify.sanitize(marked.parse(markdown));
}

// Replace [[Note Title]] wikilinks with markdown links before parsing.
// Known titles resolve to #tn-<id> fragments (intercepted by click handler).
// Unknown titles render as a styled dead link.
function processWikilinks(content) {
  const titleMap = buildNoteTitleMap();
  return content.replace(/\[\[([^\]\n]+)\]\]/g, function(_, title) {
    const id = titleMap[title.toLowerCase()];
    if (id != null) return `[${title}](#tn-${id})`;
    return `[${title}](#tn-)`;
  });
}

function _applyPreviewPostProcess(tmp) {
  tmp.querySelectorAll('a[href^="#tn-"]').forEach(a => {
    const id = a.getAttribute('href').slice(4);
    if (id) {
      a.className = 'wikilink';
      a.dataset.noteId = id;
    } else {
      a.className = 'wikilink wikilink-missing';
    }
  });
  tmp.querySelectorAll('pre code').forEach(el => hljs.highlightElement(el));
  tmp.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.removeAttribute('disabled'));
}

function renderPreviewContent(content) {
  if (editorPreviewEditOpen) {
    renderPreviewEditContent(content);
    return;
  }
  const processed = processWikilinks(content);
  const tmp = document.createElement('div');
  tmp.innerHTML = renderMarkdownSafe(processed);
  _applyPreviewPostProcess(tmp);
  editorPreviewEl.innerHTML = tmp.innerHTML;
}

// Render content in preview-edit mode: wrap each block in a .pe-block div
// annotated with its token index so clicks can round-trip back to markdown source.
function renderPreviewEditContent(rawContent) {
  const tokens = marked.lexer(rawContent);
  _previewEditBlocks = tokens.map(tok => ({ raw: tok.raw, type: tok.type }));

  // Render the full document (wikilinks + hljs) into a temp container.
  const processed = processWikilinks(rawContent);
  const tmp = document.createElement('div');
  tmp.innerHTML = renderMarkdownSafe(processed);
  _applyPreviewPostProcess(tmp);

  // Build an index: non-space token positions in _previewEditBlocks.
  const nonSpaceIdxs = [];
  _previewEditBlocks.forEach(function(b, i) { if (b.type !== 'space') nonSpaceIdxs.push(i); });

  // Wrap each rendered top-level child in a pe-block div keyed to its token index.
  editorPreviewEl.innerHTML = '';
  Array.from(tmp.children).forEach(function(el, i) {
    const wrap = document.createElement('div');
    wrap.className = 'pe-block';
    if (nonSpaceIdxs[i] !== undefined) wrap.dataset.peIdx = nonSpaceIdxs[i];
    wrap.appendChild(el);
    editorPreviewEl.appendChild(wrap);
  });

  // Hint at the bottom.
  const hint = document.createElement('p');
  hint.className = 'cm6-preview-edit-hint';
  hint.textContent = 'Click any block to edit \u2022 Ctrl+Enter to save \u2022 Esc to cancel';
  editorPreviewEl.appendChild(hint);
}

// Open an inline textarea editor over a .pe-block element.
function openPreviewEditInlineEditor(block, idx) {
  if (block.querySelector('.pe-inline-editor')) return; // already editing
  const blockData = _previewEditBlocks[idx];
  if (!blockData) return;

  const savedChildren = Array.from(block.childNodes).map(n => n.cloneNode(true));
  block.innerHTML = '';

  // Raw markdown textarea (compact, at top).
  const ta = document.createElement('textarea');
  ta.className = 'pe-inline-editor';
  const rawTrimmed = blockData.raw.trimEnd();
  const rawTrail = blockData.raw.slice(rawTrimmed.length) || '\n';
  ta.value = rawTrimmed;
  block.appendChild(ta);

  // Live rendered preview — updates on every keystroke.
  const liveEl = document.createElement('div');
  liveEl.className = 'pe-live-preview markdown-body';
  block.appendChild(liveEl);

  function updateLive() {
    const raw = ta.value;
    const processed = processWikilinks(raw);
    const tmp = document.createElement('div');
    tmp.innerHTML = renderMarkdownSafe(processed);
    _applyPreviewPostProcess(tmp);
    liveEl.innerHTML = tmp.innerHTML;
  }
  updateLive();

  requestAnimationFrame(function() {
    ta.style.height = ta.scrollHeight + 'px';
    ta.focus();
    ta.setSelectionRange(0, ta.value.length);
  });

  ta.addEventListener('input', function() {
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
    updateLive();
  });

  let done = false;

  function commitEdit() {
    if (done) return;
    done = true;
    _previewEditBlocks[idx].raw = ta.value.trimEnd() + rawTrail;
    const newContent = _previewEditBlocks.map(function(b) { return b.raw; }).join('');
    _loadingNote = true;
    editor.setValue(newContent);
    _loadingNote = false;
    document.getElementById('note-stats').textContent = noteStats(newContent);
    scheduleAutoSave();
    renderPreviewContent(newContent);
  }

  function cancelEdit() {
    if (done) return;
    done = true;
    block.innerHTML = '';
    savedChildren.forEach(function(n) { block.appendChild(n); });
  }

  ta.addEventListener('blur', commitEdit);

  ta.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      ta.removeEventListener('blur', commitEdit);
      cancelEdit();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      ta.removeEventListener('blur', commitEdit);
      commitEdit();
    }
  });
}

// ── Folder view ────────────────────────────────────────────────────────────
function showFolderView(folderId) {
  const folder = folders.find(f => f.id === folderId);
  const notes = notesByFolder[folderId] || [];

  currentFolderViewId = folderId;
  applyMainPane('folder');

  const titleEl = document.getElementById('folder-view-title');
  titleEl.textContent = folder ? folder.name : 'Folder';

  // Refresh folder share state from the server and sync the controls. The
  // share state is not carried by the folder tree, so we must fetch it from
  // GET /api/v1/shares. Best effort: a failed fetch leaves the controls as
  // they were rather than blocking the folder view.
  refreshFolderSharesFromServer().then(() => syncFolderShareControls());

  const grid = document.getElementById('folder-view-grid');
  if (notes.length === 0) {
    grid.innerHTML = '<div class="folder-view-empty">No notes in this folder yet.</div>';
    return;
  }

  grid.innerHTML = notes.map(n => {
    const tags = (n.tags || []).map(t => `<span class="fv-tag">${esc(t)}</span>`).join('');
    return `<div class="fv-card" data-action="open-note" data-note-id="${n.id}">
      <div class="fv-card-title">${esc(n.title)}</div>
      ${tags ? `<div class="fv-tags">${tags}</div>` : ''}
      <div class="fv-snippet" data-note-id="${n.id}"></div>
    </div>`;
  }).join('');

  // Lazily load content snippets for each note (up to 20).
  const toLoad = notes.slice(0, 20);
  toLoad.forEach(n => {
    api('GET', `/api/v1/notes/${n.id}`).then(note => {
      if (currentFolderViewId !== folderId) return; // stale
      const snipEl = grid.querySelector(`.fv-snippet[data-note-id="${note.id}"]`);
      if (snipEl && note.content) {
        const plain = note.content.replace(/^#+\s+.*$/mg, '').replace(/[*_`~[\]]/g, '').trim();
        snipEl.textContent = plain.slice(0, 200) + (plain.length > 200 ? '…' : '');
      }
    }).catch(() => {});
  });
}

function closeFolderView() {
  currentFolderViewId = null;
  // Leaving the folder view lands on the note that was open, else the empty
  // state — never on a blank pane.
  applyMainPane(resolveMainPane({ hasNote: !!currentNote }));
  // Hide folder share controls when leaving the folder view.
  syncFolderShareControls();
}

function noteStats(content) {
  const chars = content.length;
  const lines = content === '' ? 0 : content.split('\n').length;
  return `${chars} chars · ${lines} line${lines !== 1 ? 's' : ''}`;
}

function applyLineNumbers() {
  const on = localStorage.getItem('lineNumbers') === 'true';
  const mount = document.querySelector('.cm6-mount');
  const btn = document.getElementById('cm6-linenumbers-btn');
  if (mount) mount.classList.toggle('show-line-numbers', on);
  if (btn) btn.classList.toggle('active', on);
}

function toggleLineNumbers() {
  const on = localStorage.getItem('lineNumbers') !== 'true';
  localStorage.setItem('lineNumbers', on);
  applyLineNumbers();
}

// ── Markdown linter ──────────────────────────────────────────────────────────

function lintMarkdown(md) {
  const issues = [];
  const lines = md.split('\n');
  let lastHeadingLevel = 0;
  let blankCount = 0;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Track fenced code blocks — don't lint inside them
    if (/^```/.test(line)) { inFence = !inFence; blankCount = 0; continue; }
    if (inFence) { blankCount = 0; continue; }

    const blank = line.trim() === '';
    if (blank) { blankCount++; } else { blankCount = 0; }

    // Trailing whitespace
    if (!blank && / +$/.test(line)) {
      issues.push({ line: lineNum, severity: 'warn', msg: 'Trailing whitespace' });
    }

    // Hard tabs
    if (/\t/.test(line)) {
      issues.push({ line: lineNum, severity: 'warn', msg: 'Hard tab character' });
    }

    // Multiple consecutive blank lines
    if (blankCount === 3) {
      issues.push({ line: lineNum, severity: 'warn', msg: 'Multiple consecutive blank lines' });
    }

    // Heading checks
    const headingMatch = line.match(/^(#{1,6})\s/);
    if (headingMatch) {
      const level = headingMatch[1].length;

      // Heading level jumps (e.g. # then ###)
      if (lastHeadingLevel > 0 && level > lastHeadingLevel + 1) {
        issues.push({ line: lineNum, severity: 'warn', msg: `Heading jumps from h${lastHeadingLevel} to h${level}` });
      }
      lastHeadingLevel = level;

      // No blank line before heading (except first line or after another heading)
      if (i > 0 && lines[i - 1].trim() !== '' && !/^#{1,6}\s/.test(lines[i - 1])) {
        issues.push({ line: lineNum, severity: 'warn', msg: 'No blank line before heading' });
      }
    }

    // Bare URLs (http/https not inside [] or <>)
    const bareUrlRe = /(?<![(<\[])(https?:\/\/[^\s)>\]]+)/g;
    let m;
    while ((m = bareUrlRe.exec(line)) !== null) {
      issues.push({ line: lineNum, severity: 'warn', msg: `Bare URL: ${m[1].slice(0, 50)}${m[1].length > 50 ? '…' : ''}` });
    }
  }

  return issues;
}

// ── Links + Backlinks Panel ────────────────────────────────────────────────
let _linksGeneration = 0;
let _linksAbortController = null;

function toggleLinksPanel() {
  const panel = document.getElementById('links-panel');
  const btn = document.getElementById('cm6-links-btn');
  if (!panel) return;
  
  const isOpen = panel.classList.toggle('open');
  if (btn) btn.classList.toggle('active', isOpen);
  
  if (isOpen && currentNote) {
    loadLinksPanel(currentNote.id);
  }
}

async function loadLinksPanel() {
  const panel = document.getElementById('links-panel');
  if (!panel || !currentNote) return;
  // If the panel is closed, there is nothing to refresh — toggling it open
  // will trigger a fresh load itself.
  if (!panel.classList.contains('open')) return;
  
  const noteId = currentNote.id;
  
  // Abort any in-flight request and increment generation counter
  if (_linksAbortController) {
    _linksAbortController.abort();
  }
  _linksGeneration++;
  const thisGeneration = _linksGeneration;
  
  _linksAbortController = new AbortController();
  const signal = _linksAbortController.signal;
  
  const outboundList = document.getElementById('links-outbound');
  const backlinksList = document.getElementById('links-backlinks');
  
  // Show loading state
  outboundList.innerHTML = '<li class="links-loading">Loading…</li>';
  backlinksList.innerHTML = '<li class="links-loading">Loading…</li>';
  
  try {
    // Fetch both endpoints in parallel
    const [linksResp, backlinksResp] = await Promise.all([
      fetch(`/api/v1/notes/${noteId}/links`, { signal, credentials: 'same-origin' }),
      fetch(`/api/v1/notes/${noteId}/backlinks`, { signal, credentials: 'same-origin' })
    ]);
    
    // Guard: if generation changed, we switched notes — discard
    if (thisGeneration !== _linksGeneration) return;
    // Guard: currentNote changed (or cleared) — discard
    if (!currentNote || currentNote.id !== noteId) return;
    
    if (!linksResp.ok || !backlinksResp.ok) {
      throw new Error(`HTTP ${linksResp.status} / ${backlinksResp.status}`);
    }
    
    const linksData = await linksResp.json();
    const backlinksData = await backlinksResp.json();
    
    // Final generation check after JSON parse
    if (thisGeneration !== _linksGeneration) return;
    if (!currentNote || currentNote.id !== noteId) return;
    
    // Render outbound links — API returns a raw array of outgoingLinkJSON.
    renderOutboundLinks(outboundList, Array.isArray(linksData) ? linksData : []);
    
    // Render backlinks — API returns a raw array of Backlink.
    renderBacklinks(backlinksList, Array.isArray(backlinksData) ? backlinksData : []);
    
    // Render the one-hop graph view above the text lists. Same generation
    // guards apply: stale responses return before touching the canvas.
    renderOneHopGraph(
      document.getElementById('links-graph-canvas'),
      document.getElementById('links-graph-caption'),
      { id: noteId, title: currentNote.title },
      Array.isArray(linksData) ? linksData : [],
      Array.isArray(backlinksData) ? backlinksData : []
    );
    
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (thisGeneration !== _linksGeneration) return;
    if (!currentNote || currentNote.id !== noteId) return;
    
    outboundList.innerHTML = '<li class="links-error">Failed to load links</li>';
    backlinksList.innerHTML = '<li class="links-error">Failed to load backlinks</li>';
    clearOneHopGraph(
      document.getElementById('links-graph-canvas'),
      document.getElementById('links-graph-caption'),
      'Failed to load graph'
    );
  }
}

function renderOutboundLinks(container, links) {
  container.innerHTML = '';
  
  if (links.length === 0) {
    container.innerHTML = '<li class="links-empty">No outbound links</li>';
    return;
  }
  
  links.forEach(link => {
    const li = document.createElement('li');
    li.className = 'links-item';
    
    const statusSpan = document.createElement('span');
    statusSpan.className = 'links-item-status';
    
    const titleSpan = document.createElement('span');
    titleSpan.className = 'links-item-title';
    titleSpan.textContent = link.to_title || link.raw_target;
    
    if (link.ambiguous) {
      li.classList.add('ambiguous');
      statusSpan.textContent = '(ambiguous)';
    } else if (link.unresolved) {
      li.classList.add('unresolved');
      statusSpan.textContent = '(unresolved)';
    } else {
      li.classList.add('resolved', 'clickable');
      statusSpan.textContent = '';
      li.setAttribute('data-note-id', link.to_note_id);
      li.addEventListener('click', () => {
        if (link.to_note_id) {
          openNote(link.to_note_id);
        }
      });
    }
    
    const rawSpan = document.createElement('span');
    rawSpan.className = 'links-item-raw';
    rawSpan.textContent = `[[${link.raw_target}]]`;
    
    li.appendChild(statusSpan);
    li.appendChild(titleSpan);
    li.appendChild(rawSpan);
    container.appendChild(li);
  });
}

function renderBacklinks(container, backlinks) {
  container.innerHTML = '';
  
  if (backlinks.length === 0) {
    container.innerHTML = '<li class="links-empty">No backlinks</li>';
    return;
  }
  
  backlinks.forEach(backlink => {
    const li = document.createElement('li');
    li.className = 'links-item resolved clickable';
    li.setAttribute('data-note-id', backlink.from_note_id);
    
    const titleSpan = document.createElement('span');
    titleSpan.className = 'links-item-title';
    titleSpan.textContent = backlink.from_title;
    
    const rawSpan = document.createElement('span');
    rawSpan.className = 'links-item-raw';
    rawSpan.textContent = backlink.link_text || `[[${backlink.from_title}]]`;
    
    li.appendChild(titleSpan);
    li.appendChild(rawSpan);
    
    li.addEventListener('click', () => {
      if (backlink.from_note_id) {
        openNote(backlink.from_note_id);
      }
    });
    
    container.appendChild(li);
  });
}

// ── One-hop neighbourhood graph ────────────────────────────────────────────
//
// The graph is an *enhancement* over the text lists: the lists remain the
// keyboard-accessible and screen-reader surface (the canvas is aria-hidden).
// Resolved neighbour nodes are clickable; ghost and ambiguous nodes are not.
//
// Layout is deterministic: same note + same data → same picture, every time.
// Neighbours are sorted by (status, label, direction) and placed on an
// ellipse around the pinned centre. The node cap keeps hub notes readable;
// when the cap fires, the caption shows "showing N of M".
//
// No vendored library — for tens of nodes a hand-rolled canvas is shorter
// and dependency-free. Vendoring D3 would cost 200KB for a feature the
// panel-size canvas does not need.

// _layoutCache is a WeakMap<canvas, layout> so the click handler can find
// the node that was hit without recomputing. The canvas itself is the key,
// so the entry dies with the canvas when the panel is torn down.
const _layoutCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;

// _graphColours resolves status colours from the current theme's computed
// CSS variables so the canvas matches the surrounding panel in any theme.
function _graphColours() {
  const s = (typeof getComputedStyle !== 'undefined')
    ? getComputedStyle(document.documentElement)
    : null;
  const g = (name, fallback) => (s && s.getPropertyValue(name).trim()) || fallback;
  return {
    bg:         g('--bg-editor',        '#ffffff'),
    text:       g('--text',             '#222222'),
    textMute:   g('--text-mute',        '#888888'),
    textDim:    g('--text-dim',         '#aaaaaa'),
    border:     g('--border',           '#dddddd'),
    accent:     g('--accent',           '#222222'),
    warning:    g('--color-warning',    '#c87800'),
    error:      g('--color-error',      '#c00'),
  };
}

// renderOneHopGraph paints the one-hop neighbourhood onto the canvas and
// updates the caption. Called from loadLinksPanel inside the same abort +
// generation guard that protects the text lists, so a stale response never
// reaches this function for the wrong note.
function renderOneHopGraph(canvas, caption, centre, outbound, backlinks) {
  if (!canvas || !caption) return;
  if (!centre) { clearOneHopGraph(canvas, caption, ''); return; }

  // Size the bitmap to the CSS box at device pixel ratio for crisp text.
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height || 240));
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);

  const layout = _layoutOneHopGraph(centre, outbound, backlinks, w, h);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const c = _graphColours();

  // Clear.
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, w, h);

  // Empty state: neither outbound nor backlinks. Render a centred text
  // message rather than a blank canvas (acceptance #5).
  if (layout.totalCount === 0) {
    ctx.fillStyle = c.textMute;
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No links — nothing points here, and this note points nowhere.', w / 2, h / 2);
    caption.textContent = '0 neighbours';
    if (_layoutCache) _layoutCache.set(canvas, null);
    return;
  }

  // Edges first, under the nodes.
  layout.edges.forEach(edge => {
    const a = edge.from, b = edge.to;
    ctx.strokeStyle = (b.status === 'ghost') ? c.textDim
                    : (b.status === 'ambiguous') ? c.warning
                    : c.border;
    ctx.lineWidth = 1;
    ctx.setLineDash((b.status === 'ghost') ? [3, 3] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Arrowhead toward the non-centre end. Direction decides which end.
    const outDir = b.directions.indexOf('out') !== -1;
    const inDir  = b.directions.indexOf('in')  !== -1;
    const head = 6;
    const drawHead = (tx, ty, fx, fy) => {
      const ang = Math.atan2(ty - fy, tx - fx);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - head * Math.cos(ang - Math.PI / 7),
                 ty - head * Math.sin(ang - Math.PI / 7));
      ctx.lineTo(tx - head * Math.cos(ang + Math.PI / 7),
                 ty - head * Math.sin(ang + Math.PI / 7));
      ctx.closePath();
      ctx.fill();
    };
    if (outDir) drawHead(b.x, b.y, a.x, a.y);
    if (inDir)  drawHead(a.x, a.y, b.x, b.y);
  });

  // Nodes.
  const R = 10;
  layout.nodes.forEach(node => {
    let fill, stroke, textColor;
    if (node.status === 'centre') {
      // The centre dot is filled with the accent colour, so its label cannot
      // sit inside it (nothing legible fits in a 10px radius, and painting the
      // label in the background colour made it a smudge). It is drawn below
      // the dot like every other label, in the normal text colour.
      fill = c.accent; stroke = c.accent; textColor = c.text;
    } else if (node.status === 'resolved') {
      fill = c.bg; stroke = c.accent; textColor = c.text;
    } else if (node.status === 'ambiguous') {
      fill = c.bg; stroke = c.warning; textColor = c.warning;
    } else { // ghost
      fill = c.bg; stroke = c.textDim; textColor = c.textDim;
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, R, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = (node.status === 'centre') ? 0 : 1.5;
    if (node.status !== 'centre') { ctx.strokeStyle = stroke; ctx.stroke(); }

    // Label, rendered as text (not innerHTML — canvas text has no HTML
    // interpretation, but this matches the acceptance criterion explicitly).
    const label = (node.label || '').trim();
    if (!label) return;
    ctx.fillStyle = textColor;
    ctx.font = (node.status === 'centre') ? '600 12px system-ui, sans-serif'
                                          : '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const maxW = Math.max(40, w / 3);
    const y = node.y + R + 3;
    const truncated = _truncateLabel(ctx, label, maxW);
    ctx.fillText(truncated, node.x, y);
  });

  // Caption — explicit "showing N of M" line when capped, otherwise the
  // neighbour count. Empty state is already handled above.
  let captionText;
  if (layout.capped) {
    captionText = 'showing ' + layout.shownCount + ' of ' + layout.totalCount + ' neighbours';
  } else if (layout.totalCount === 1) {
    captionText = '1 neighbour';
  } else {
    captionText = layout.totalCount + ' neighbours';
  }
  caption.textContent = captionText;

  // Stash for hit-testing.
  if (_layoutCache) _layoutCache.set(canvas, layout);
}

// clearOneHopGraph is the explicit-empty-state path used by the error
// branch of loadLinksPanel — it wipes the canvas and (optionally) writes a
// one-line caption rather than leaving a stale picture.
function clearOneHopGraph(canvas, caption, message) {
  if (canvas) {
    if (_layoutCache) _layoutCache.set(canvas, null);
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (ctx) {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width || canvas.width || 1));
      const h = Math.max(1, Math.floor(rect.height || canvas.height || 240));
      const c = _graphColours();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = c.bg;
      ctx.fillRect(0, 0, w, h);
      if (message) {
        ctx.fillStyle = c.textMute;
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(message, w / 2, h / 2);
      }
    }
  }
  if (caption) caption.textContent = message || '';
}

// One-time wiring: click handler on the canvas. The first call to
// renderOneHopGraph attaches this; subsequent renders only update the
// layout stored in _layoutCache. Clicks on resolved nodes call openNote;
// everything else (centre, ghost, ambiguous) is ignored.
function _attachGraphClickHandler(canvas) {
  if (canvas._graphClickAttached) return;
  canvas._graphClickAttached = true;
  canvas.style.cursor = 'default';
  canvas.addEventListener('click', function(ev) {
    const layout = _layoutCache && _layoutCache.get(canvas);
    if (!layout) return;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const hit = _graphHitTest(layout, x, y);
    // isNavigableHit (graph-utils.js) is the single definition of "this click
    // navigates": resolved node with a concrete note id. Ghost, ambiguous,
    // centre and empty-canvas clicks all fall through as no-ops.
    if (!isNavigableHit(hit)) return;
    // Resolved node clicked — navigate via the same path as the text list.
    if (typeof openNote === 'function') openNote(hit.noteId);
  });
  canvas.addEventListener('mousemove', function(ev) {
    const layout = _layoutCache && _layoutCache.get(canvas);
    if (!layout) return;
    const rect = canvas.getBoundingClientRect();
    const hit = _graphHitTest(layout, ev.clientX - rect.left, ev.clientY - rect.top);
    // Same predicate as the click handler — a node the cursor calls
    // "clickable" is exactly one a click will navigate.
    const clickable = isNavigableHit(hit);
    canvas.style.cursor = clickable ? 'pointer' : 'default';
    canvas.title = clickable ? (hit.label || '') : '';
  });
}

// Hook the click handler into the render path. renderOneHopGraph calls
// _attachGraphClickHandler on every paint — cheap (idempotent), and it
// means a freshly created canvas always ends up wired.
(function _wireGraphClicks() {
  const orig = renderOneHopGraph;
  renderOneHopGraph = function(canvas, caption, centre, outbound, backlinks) {
    orig(canvas, caption, centre, outbound, backlinks);
    if (canvas) _attachGraphClickHandler(canvas);
  };
})();

function applyLintSetting() {
  const enabled = localStorage.getItem('autoLint') === 'true';
  const panel = document.getElementById('lint-panel');
  if (!panel) return;
  if (enabled) {
    panel.classList.add('open');
    runLint();
  } else {
    panel.classList.remove('open');
  }
}

function runLint() {
  if (localStorage.getItem('autoLint') !== 'true' || !editor) return;
  const panel = document.getElementById('lint-panel');
  if (!panel) return;
  const issues = lintMarkdown(editor.getValue());
  panel.innerHTML = '';
  if (issues.length === 0) {
    panel.innerHTML = '<div class="lint-panel-empty">No issues found</div>';
  } else {
    issues.forEach(function(issue) {
      const row = document.createElement('div');
      row.className = `lint-issue ${issue.severity}`;
      row.innerHTML = `<span class="lint-issue-line">Line ${issue.line}</span><span class="lint-issue-msg">${issue.msg}</span>`;
      row.addEventListener('click', function() {
        if (!editor) return;
        const view = editor._view;
        const line = view.state.doc.line(Math.min(issue.line, view.state.doc.lines));
        view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
        view.focus();
      });
      panel.appendChild(row);
    });
  }
}

// ── Note view switcher ─────────────────────────────────────────────────────
// One control, four views. The state each view implies lives in viewClasses()
// (web/static/js/default-note-view.js) so the mapping is testable without a DOM;
// this function only puts that state on screen.

function setNoteView(view, { persist = true } = {}) {
  const c = viewClasses(view);
  const wrap = document.querySelector('.cm6-wrap');
  const mount = document.querySelector('.cm6-mount');
  const area = document.querySelector('.editor-area');
  if (!wrap || !mount || !editorPreviewEl) return c.mode;

  // The pane must render the current text before we reveal it: a preview left
  // over from the previous note would show the wrong note for a moment.
  if (c.previewShown) renderPreviewContent(editor.getValue());

  wrap.className = c.wrap;
  mount.style.display = c.mountShown ? '' : 'none';
  editorPreviewEl.style.display = c.previewShown ? '' : 'none';
  if (area) area.classList.toggle('reading', c.reading);

  // Keep the legacy booleans honest: preview-edit and split still have their own
  // implementations, and a stale flag would make the next toggle close the wrong
  // thing.
  editorPreviewOpen = c.mode === 'preview' || c.mode === 'reading';
  editorSplitOpen = c.mode === 'split';
  editorPreviewEditOpen = false;

  const switcher = document.getElementById('view-switcher');
  if (switcher) {
    Array.prototype.forEach.call(switcher.querySelectorAll('button'), function(b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === c.mode));
    });
  }
  const sel = document.getElementById('default-note-view-select');
  if (sel) sel.value = c.mode;

  if (persist) {
    // One fact, one key: the setting and the last choice are the same
    // preference, so writing both would eventually contradict itself.
    try { localStorage.setItem('defaultNoteView', c.mode); } catch (e) {}
    try { localStorage.setItem('editorViewMode', c.mode); } catch (e) {}
  }
  if (c.mountShown && editor) { try { editor.focus(); } catch (e) {} }
  return c.mode;
}

// applyNoteOpenView applies the stored view when a note is opened. A new note
// always opens in the editor; an existing one uses the saved preference.
function applyNoteOpenView(isNew) {
  let stored = null;
  try { stored = localStorage.getItem('defaultNoteView'); } catch (e) {}
  const targetView = computeTargetView(isNew, stored);
  setNoteView(targetView, { persist: false });
  if (shouldResetPreviewScroll(targetView) && editorPreviewEl) editorPreviewEl.scrollTop = 0;
}

// The switcher itself: one handler, four buttons, no state of its own.
(function wireViewSwitcher() {
  const switcher = document.getElementById('view-switcher');
  if (!switcher) return;
  switcher.addEventListener('click', function(e) {
    const btn = e.target.closest('button[data-view]');
    if (!btn) return;
    setNoteView(btn.getAttribute('data-view'));
  });
})();

// ── Markdown table formatter ──────────────────────────────────────────────

function _tableParseRow(text) {
  const inner = text.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map(c => c.trim());
}
function _tableSepRow(cells) {
  return cells.length > 0 && cells.every(c => /^[-: ]+$/.test(c) || c === '');
}
function _tableFormat(lines) {
  const rows = lines.map(_tableParseRow);
  const maxCols = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < maxCols) r.push(''); });
  const widths = Array.from({ length: maxCols }, (_, c) =>
    Math.max(3, ...rows.map(r => (r[c] || '').length))
  );
  const formatted = rows.map(row => {
    const sep = _tableSepRow(row);
    return '| ' + row.map((c, i) => sep ? '-'.repeat(widths[i]) : c.padEnd(widths[i])).join(' | ') + ' |';
  });
  return { formatted, widths };
}

function formatTableAtCursor() {
  const view = editor._view;
  const state = view.state;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);

  if (!line.text.trim().startsWith('|')) {
    showNotification('Cursor is not inside a markdown table');
    return;
  }

  let startLn = line.number, endLn = line.number;
  while (startLn > 1 && state.doc.line(startLn - 1).text.trim().startsWith('|')) startLn--;
  while (endLn < state.doc.lines && state.doc.line(endLn + 1).text.trim().startsWith('|')) endLn++;

  const tableLines = [];
  for (let i = startLn; i <= endLn; i++) tableLines.push(state.doc.line(i).text);

  const { formatted } = _tableFormat(tableLines);
  const tableFrom = state.doc.line(startLn).from;
  const tableTo = state.doc.line(endLn).to;
  const newText = formatted.join('\n');

  if (newText === tableLines.join('\n')) return; // already formatted

  // Keep cursor on same row, col 0
  const curRow = line.number - startLn;
  const rowOffset = formatted.slice(0, curRow).join('\n').length + (curRow > 0 ? 1 : 0);

  view.dispatch({
    changes: { from: tableFrom, to: tableTo, insert: newText },
    selection: { anchor: tableFrom + rowOffset + Math.min(pos - line.from, formatted[curRow].length) },
  });
  view.focus();
}

function onEditorChange() {
  if (_loadingNote) return;
  // Dismiss the paste-conversion bar on any user edit (the paste state is
  // cleared before dispatch in convertPasteToTable so this won't close it mid-convert).
  if (_pendingTablePaste) hideTablePasteBar();
  scheduleAutoSave();
  const content = editor.getValue();
  document.getElementById('note-stats').textContent = noteStats(content);
  if ((editorPreviewOpen || editorSplitOpen || editorPreviewEditOpen) && editorPreviewEl) {
    renderPreviewContent(content);
  }
  runLint();
}

// scheduleAutoSave flips the save indicator to "saving" and (re)arms the
// debounced autosave timer. It is a no-op once the session has expired:
// re-arming a doomed save would just spam the server with 401s while the
// user keeps typing, and the session-expired banner is already telling them
// to reload. Mirrored by session-expiry.test.js.
function scheduleAutoSave() {
  if (!canScheduleAutoSave(sessionExpired)) return;
  setSaveStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(autoSave, AUTO_SAVE_DELAY_MS);
}

// handleSessionExpired puts the app into a terminal "session dead" state: it
// raises a persistent banner, freezes the save indicator on "error", and
// cancels the pending autosave so the editor stops hammering the server with
// doomed 401s. Idempotent — only the first 401 does the work. The note text
// is deliberately left untouched in the editor so the user can copy it out
// before reloading. Mirrored by session-expiry.test.js.
function handleSessionExpired() {
  if (sessionExpired) return;
  sessionExpired = true;
  clearTimeout(saveTimer);
  setSaveStatus(computeSaveStatusOnError());
  const banner = document.getElementById('session-expired-banner');
  if (banner) banner.style.display = 'block';
}

async function autoSave() {
  if (!canAutoSave(sessionExpired, currentNote)) return;  // session is dead or no note loaded
  const content = editor.getValue();
  if (journalEntry) {
    try {
      await api('PUT', `/api/v1/journals/${encodeURIComponent(journalEntry.journalId)}/entries/${journalEntry.date}`, { content });
      setSaveStatus(computeSaveStatusOnSuccess());
    } catch (e) {
      if (e.status === 507) {
        document.getElementById('disk-full-banner').style.display = 'block';
      }
      setSaveStatus(computeSaveStatusOnError());
    }
    return;
  }
  try {
    const res = await api('PATCH', `/api/v1/notes/${currentNote.id}`, {
      content,
      content_hash: currentNote.content_hash,
    });
    currentNote.content_hash = res.content_hash;
    setSaveStatus(computeSaveStatusOnSuccess());
  } catch (e) {
    if (e.status === 409) {
      showConflictModal();
    } else if (e.status === 507) {
      setSaveStatus(computeSaveStatusOnError());
      document.getElementById('disk-full-banner').style.display = 'block';
    } else {
      setSaveStatus(computeSaveStatusOnError());
    }
  }
}

function setSaveStatus(state) {
  const el = document.getElementById('save-status');
  el.className = 'save-status ' + state;
  el.textContent = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Error';
}

async function onTitleChange() {
  if (!currentNote || journalEntry) return;
  const title = document.getElementById('note-title').value.trim();
  if (!title || title === currentNote.title) return;
  const updated = await api('PATCH', `/api/v1/notes/${currentNote.id}`, { title }).catch(() => null);
  currentNote.title = title;
  if (updated && updated.slug) {
    currentNote.slug = updated.slug;
    history.replaceState({ noteId: currentNote.id }, '', noteDeepLink(currentNote));
  }
  // Update the in-memory list so renderTree() shows the new title immediately.
  const updateInList = list => { const n = list.find(n => n.id === currentNote.id); if (n) n.title = title; };
  updateInList(rootNotes);
  for (const fid of Object.keys(notesByFolder)) updateInList(notesByFolder[fid]);
  renderTree();
}

async function onTagsChange() {
  if (!currentNote || journalEntry) return;
  const raw = document.getElementById('note-tags').value;
  const tags = raw.split(',').map(t => t.trim()).filter(Boolean);
  await api('PATCH', `/api/v1/notes/${currentNote.id}`, { tags }).catch(() => {});
  currentNote.tags = tags;
}

function promptCreateNote() {
  const sel = document.getElementById('new-note-folder');
  sel.innerHTML = '<option value="">Root</option>';
  for (const f of folders) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.name;
    sel.appendChild(opt);
  }
  sel.value = currentFolderId || '';
  document.getElementById('new-note-title').value = '';
  document.getElementById('new-note-error').textContent = '';
  document.getElementById('new-note-modal').style.display = 'flex';
  document.getElementById('new-note-title').focus();
}

function closeNewNoteModal() {
  document.getElementById('new-note-modal').style.display = 'none';
}

async function submitNewNote() {
  const title = document.getElementById('new-note-title').value.trim();
  if (!title) {
    document.getElementById('new-note-error').textContent = 'Title is required.';
    return;
  }
  const folderVal = document.getElementById('new-note-folder').value;
  const folderId = folderVal ? parseInt(folderVal) : null;
  try {
    const note = await api('POST', '/api/v1/notes', { title, folder_id: folderId, tags: [] });
    closeNewNoteModal();
    if (folderId) {
      loadedFolderIds.delete(folderId);
      await loadFolderNotes(folderId);
    } else {
      rootNotes = await api('GET', '/api/v1/notes/root').catch(() => rootNotes);
    }
    await openNote(note.id, { isNew: true });
  } catch (e) {
    document.getElementById('new-note-error').textContent = e.message || 'Failed to create note.';
  }
}

function promptCreateFolder() {
  const sel = document.getElementById('new-folder-parent');
  sel.innerHTML = '<option value="">Root (no parent)</option>';
  for (const f of folders) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.name;
    sel.appendChild(opt);
  }
  sel.value = currentFolderId || '';
  document.getElementById('new-folder-name').value = '';
  document.getElementById('new-folder-error').textContent = '';
  document.getElementById('new-folder-modal').style.display = 'flex';
  document.getElementById('new-folder-name').focus();
}

function closeNewFolderModal() {
  document.getElementById('new-folder-modal').style.display = 'none';
}

async function submitNewFolder() {
  const name = document.getElementById('new-folder-name').value.trim();
  if (!name) {
    document.getElementById('new-folder-error').textContent = 'Name is required.';
    return;
  }
  const parentVal = document.getElementById('new-folder-parent').value;
  const parentId = parentVal ? parseInt(parentVal) : null;
  try {
    await api('POST', '/api/v1/folders', { name, parent_id: parentId });
    closeNewFolderModal();
    await loadFolderTree();
  } catch (e) {
    document.getElementById('new-folder-error').textContent = e.message || 'Failed to create folder.';
  }
}

async function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback for HTTP (non-secure) contexts where navigator.clipboard is unavailable
  const el = document.createElement('textarea');
  el.value = text;
  el.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
}

async function shareNote() {
  if (!currentNote) return;
  // A note has exactly one share token, and issuing a new one replaces the
  // old value in a single UPDATE. So this is one request: a clear-then-issue
  // pair would open a window where the note is unshared, and a failure in the
  // second request would kill the existing link without replacing it.
  if (currentNote.share_token) {
    const confirmed = confirm(
      'This note already has a share link. Generating a new one replaces it, ' +
      'and the existing link stops working immediately.'
    );
    if (!confirmed) return;
  }
  // Offer an optional deadline. The prompt accepts a number of hours or empty
  // for no expiry. A non-positive or non-numeric value (other than empty) is
  // rejected so a typo cannot produce a link that is already dead.
  const expiryInput = prompt(
    'Set a deadline for this link (hours from now), or leave empty for no expiry:',
    ''
  );
  if (expiryInput === null) return; // cancelled
  const body = {};
  if (expiryInput.trim() !== '') {
    const hours = Number(expiryInput);
    if (!Number.isFinite(hours) || hours <= 0) {
      showNotification('Deadline must be a positive number of hours.');
      return;
    }
    body.expires_at = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }
  let res;
  try {
    res = await api('POST', `/api/v1/notes/${currentNote.id}/share`, body);
  } catch (e) {
    showNotification(`Could not create share link: ${e.message || 'request failed'}`);
    return;
  }
  // A 200 that carries no usable token would be reported as success while no
  // link exists, so it is treated as a failure rather than copying an empty URL.
  if (!res || typeof res.share_token !== 'string' || res.share_token === '') {
    showNotification('Share link could not be created.');
    return;
  }
  currentNote.share_token = res.share_token;
  if (body.expires_at) {
    currentNote.expires_at = body.expires_at;
  } else {
    currentNote.expires_at = null;
  }
  syncShareControls();
  const url = `${location.origin}/s/${res.share_token}`;
  await copyToClipboard(url).catch(() => {});
  showNotification(`Share link copied: ${url}`);
}

// revokeShare stops sharing and leaves it stopped. It never issues a token:
// generating one here would revoke and immediately re-publish, which is the
// behaviour that made the old "clear" button a lie.
async function revokeShare() {
  if (!currentNote || !currentNote.share_token) return;
  if (!confirm('Revoke the share link? The existing link stops working immediately.')) return;
  let res;
  try {
    res = await api('POST', `/api/v1/notes/${currentNote.id}/share`, { clear: true });
  } catch (e) {
    showNotification(`Could not revoke share link: ${e.message || 'request failed'}`);
    return;
  }
  // Only a response reporting no token proves the revoke. A 200 that still
  // carries a token means the link is live whatever the status says.
  if (!res || res.share_token !== null) {
    showNotification('Revoke did not take effect; the share link is still live.');
    return;
  }
  currentNote.share_token = null;
  currentNote.expires_at = null;
  syncShareControls();
  showNotification('Share link revoked.');
}

// The share control reflects whether the open note has a live link: Unshare is
// only useful when there is something to revoke, and showing it otherwise would
// invite a click that cannot do anything. On an expired link both controls are
// hidden as well — but hiding them is presentation, not enforcement: a tab or
// panel opened before the deadline passed keeps its buttons, so the deadline
// write below re-reads the share state first, and the server refuses a revival
// with 409 whatever this page believes.
function syncShareControls() {
  const btn = document.getElementById('unshare-btn');
  const expired = currentNote && currentNote.share_token && isExpired(currentNote.expires_at);
  if (btn) {
    btn.hidden = !(currentNote && currentNote.share_token) || expired;
  }
  // Show expiry info if the note has a share link.
  const expiryEl = document.getElementById('share-expiry-info');
  const controlsEl = document.getElementById('share-expiry-controls');
  const clearBtn = document.getElementById('share-clear-deadline-btn');
  if (expiryEl) {
    if (currentNote && currentNote.share_token) {
      if (currentNote.expires_at) {
        if (isExpired(currentNote.expires_at)) {
          expiryEl.textContent = `Expired: ${formatExpiry(currentNote.expires_at)}`;
        } else {
          expiryEl.textContent = `Expires: ${formatExpiry(currentNote.expires_at)}`;
        }
        expiryEl.hidden = false;
      } else {
        expiryEl.textContent = 'No expiry';
        expiryEl.hidden = false;
      }
      // Deadline controls are reachable from the editor only when the link is live.
      if (controlsEl) controlsEl.hidden = isExpired(currentNote.expires_at);
      // "No expiry" is a no-op when there is nothing to clear.
      if (clearBtn) clearBtn.disabled = !currentNote.expires_at;
    } else {
      expiryEl.hidden = true;
      if (controlsEl) controlsEl.hidden = true;
    }
  }
}

// setShareExpiry changes the deadline of the current note's share link without
// rotating its token, so URLs already handed out keep working.
async function setShareExpiry(hours) {
  if (!currentNote || !currentNote.share_token) return;
  if (!Number.isFinite(hours) || hours <= 0) {
    showNotification('Deadline must be a positive number of hours.');
    return;
  }
  // A deadline edit must never revive a link that has already expired. The
  // server refuses that with 409 (`expires_at` and `clear_expiry` alike — a
  // cleared deadline is the stronger revival, since it would make the link
  // immortal), and it is the authority: this pre-check only saves the round
  // trip in the common case. It re-reads the share state rather than trusting
  // the page, which may have been open since before the deadline passed.
  let live = true;
  try {
    const shares = await api('GET', '/api/v1/shares');
    if (Array.isArray(shares)) {
      const row = shares.filter(s => s.kind !== 'folder' && Number(s.note_id) === Number(currentNote.id))[0];
      live = !!row && !isExpired(row.expires_at);
    }
  } catch (e) {
    live = true; // a failed refresh must not lock the user out of their own link
  }
  if (!live) {
    showNotification('This link has expired. Share the note again for a new link — the expired URL stays dead.');
    syncShareControls();
    return;
  }
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  try {
    const res = await api('PATCH', `/api/v1/notes/${currentNote.id}/share`, { expires_at: expiresAt });
    if (res && res.expires_at) {
      currentNote.expires_at = res.expires_at;
      syncShareControls();
      showNotification(`Share deadline set to ${formatExpiry(res.expires_at)}.`);
    }
  } catch (e) {
    if (await applyShareRefusal(e)) return;
    showNotification(`Could not set deadline: ${e.message || 'request failed'}`);
  }
}

// clearShareExpiry removes the deadline from the current note's share link,
// making it immortal again. Uses PATCH with clear_expiry: true — NOT {clear:true},
// which on POST means revoke.
//
// There is no pre-check here, on purpose: clearing a live deadline is harmless,
// and on an expired link the server answers 409. The refusal is the server's
// answer, not something this panel is allowed to decide.
async function clearShareExpiry() {
  if (!currentNote || !currentNote.share_token) return;
  try {
    const res = await api('PATCH', `/api/v1/notes/${currentNote.id}/share`, { clear_expiry: true });
    if (res && res.expires_at === null) {
      currentNote.expires_at = null;
      syncShareControls();
      showNotification('Share deadline removed; link has no expiry.');
    }
  } catch (e) {
    if (await applyShareRefusal(e)) return;
    showNotification(`Could not clear deadline: ${e.message || 'request failed'}`);
  }
}

// applyShareRefusal reports a server refusal of a deadline edit and re-syncs the
// panel, and returns true when it handled the error.
//
// The interesting case is 409: the link expired between this page being drawn and
// the click, so the panel is stale. The server's message is shown as-is — it says
// what to do (share the note again) and a generic "request failed" would throw
// that away — and the state is re-read so the controls stop offering an edit that
// cannot work. Every other status is left to the caller's own message.
async function applyShareRefusal(e) {
  if (!e || e.status !== 409) return false;
  await refreshShareExpiryFromServer();
  showNotification(e.message || 'This share link has expired. Share the note again for a new link.');
  return true;
}

// refreshShareExpiryFromServer re-reads the caller's share list and applies the
// server's current deadline to the open note. Best effort: a failed refresh
// leaves the panel as it was rather than reporting a second error over the first.
async function refreshShareExpiryFromServer() {
  if (!currentNote) return;
  try {
    const shares = await api('GET', '/api/v1/shares');
    if (!Array.isArray(shares)) return;
    const row = shares.filter(s => Number(s.note_id) === Number(currentNote.id))[0];
    if (!row) return;
    currentNote.expires_at = row.expires_at || null;
    syncShareControls();
  } catch (_) {
    // The refusal already told the user what matters; this is presentation.
  }
}

// showSharedLinksModal fetches the caller's own share links and renders them
// in a modal. Only token_prefix is shown — never the full token.
// _sharedLinksTrigger remembers the element that opened the panel so focus can
// be returned to it on close — keyboard users should not lose their place.
let _sharedLinksTrigger = null;
// sharedLinkTarget says what one row of GET /api/v1/shares is and where its
// revoke lives.
//
// The endpoint returns two kinds of link in one list — a note link (/s/<token>)
// and a folder link (/f/<token>) — each tagged with `kind`. A folder row carries
// folder_id and a null note_id, so reading note_id blindly would post a revoke
// to /api/v1/notes/null/share for half the list: the folder link would stay live
// while the panel said it had been revoked. The kind decides the route, and the
// route decides which id is read. A row with no kind (an older server) is a note
// row, which is what the endpoint answered before folders were listed.
function sharedLinkTarget(s) {
  if (s && s.kind === 'folder') {
    const id = Number(s.folder_id);
    return { kind: 'folder', id, revokePath: `/api/v1/folders/${id}/share` };
  }
  const id = Number(s && s.note_id);
  return { kind: 'note', id, revokePath: `/api/v1/notes/${id}/share` };
}

// renderSharedLinkRow renders one shared link. Kept out of the modal on purpose:
// it is the whole of what a row promises (which link, which id, which actions),
// and a pure function can be asserted without a DOM.
//
// A folder row offers Revoke and nothing else. A folder's deadline is set from
// the folder's own share control, not from this list — the panel's deadline
// actions PATCH /api/v1/notes/:id/share, which takes a note id.
function renderSharedLinkRow(s) {
  const target = sharedLinkTarget(s);
  const expired = isExpired(s.expires_at);
  const expiry = s.expires_at ? formatExpiry(s.expires_at) : 'never';
  const viewed = s.last_viewed_at ? formatExpiry(s.last_viewed_at) : 'never';
  const rowClass = expired ? 'shared-link-row expired' : 'shared-link-row';
  // Expired rows show an "EXPIRED" badge and no actions — the link no longer
  // resolves, so Set deadline / Clear / Revoke would be noise.
  const metaLine = expired
    ? `<span>Expired: ${esc(expiry)}</span>`
    : `<span>Expires: ${esc(expiry)}</span>`;
  const kindLine = target.kind === 'folder'
    ? '<span class="shared-link-kind" title="This link opens a folder, not a note">folder</span>'
    : '';
  let actions;
  if (expired) {
    actions = '<span class="shared-link-expired-badge" aria-label="Share link expired">Expired</span>';
  } else if (target.kind === 'folder') {
    actions = `<div class="shared-link-actions">
            <button class="shared-link-revoke-btn" data-kind="folder" data-folder-id="${target.id}" data-action="revoke" aria-label="Revoke the link to folder ${esc(s.title)}">Revoke</button>
          </div>`;
  } else {
    actions = `<div class="shared-link-actions">
            <button class="shared-link-deadline-btn" data-kind="note" data-note-id="${target.id}" data-action="set-deadline" aria-label="Set deadline for ${esc(s.title)}">Deadline</button>
            ${s.expires_at ? `<button class="shared-link-clear-deadline-btn" data-kind="note" data-note-id="${target.id}" data-action="clear-deadline" aria-label="Remove deadline for ${esc(s.title)}">No expiry</button>` : ''}
            <button class="shared-link-revoke-btn" data-kind="note" data-note-id="${target.id}" data-action="revoke" aria-label="Revoke share for ${esc(s.title)}">Revoke</button>
          </div>`;
  }
  return `<div class="${rowClass}" data-kind="${target.kind}" data-share-id="${target.id}" data-note-id="${target.kind === 'note' ? target.id : ''}">
        <div class="shared-link-info">
          <span class="shared-link-title">${esc(s.title)}</span>
          ${kindLine}
          <span class="shared-link-prefix">${esc(s.token_prefix)}</span>
        </div>
        <div class="shared-link-meta">
          ${metaLine}
          <span>Last viewed: ${esc(viewed)}</span>
        </div>
        ${actions}
      </div>`;
}

// showSharedLinksModal fetches the caller's own share links — note links and
// folder links — and renders them in a modal. Only token_prefix is shown, never
// the full token. The server decides the order (newest first, ties broken
// stably); nothing here sorts, so what the panel shows is what the API said.
async function showSharedLinksModal() {
  _sharedLinksTrigger = document.activeElement;
  const modal = document.getElementById('shared-links-modal');
  const list = document.getElementById('shared-links-list');
  const loading = document.getElementById('shared-links-loading');
  const error = document.getElementById('shared-links-error');
  if (!modal) return;
  modal.style.display = 'flex';
  list.innerHTML = '';
  loading.style.display = 'block';
  error.textContent = '';
  // Move focus into the panel so screen readers announce it and keyboard
  // users can navigate the contents. The Close button is the safest target:
  // it is always present, always focusable, and dismisses the panel.
  const closeBtn = document.getElementById('shared-links-close-btn');
  if (closeBtn) closeBtn.focus();
  try {
    const shares = await api('GET', '/api/v1/shares');
    loading.style.display = 'none';
    if (!Array.isArray(shares) || shares.length === 0) {
      list.innerHTML = '<p class="shared-links-empty">No shared links.</p>';
      return;
    }
    list.innerHTML = shares.map(renderSharedLinkRow).join('');
  } catch (e) {
    loading.style.display = 'none';
    error.textContent = e.message || 'Failed to load shared links.';
  }
}

function closeSharedLinksModal() {
  const modal = document.getElementById('shared-links-modal');
  if (modal) modal.style.display = 'none';
  // Return focus to the trigger so keyboard users land where they started.
  const trigger = _sharedLinksTrigger;
  _sharedLinksTrigger = null;
  if (trigger && typeof trigger.focus === 'function') {
    try { trigger.focus(); } catch (e) {}
  }
}

// revokeShareFromPanel revokes a link from the shared-links panel, whichever
// kind it is: a note link is cleared on POST /api/v1/notes/:id/share, a folder
// link on POST /api/v1/folders/:id/share, both with {clear:true}.
//
// It proves the revoke by what the server answers: a 200 with share_token: null
// is the only shape that means "the token is gone". The panel cannot fetch the
// public URL to watch it 404 (no CORS, no session), so this is the proof it has —
// and it is why the check is on the body rather than on the status code.
//
// The kind comes from the row (sharedLinkTarget), never from which id happens to
// be present: posting a folder's revoke to /api/v1/notes/null/share would leave
// a recursive link live while the panel said it was revoked.
async function revokeShareFromPanel(kind, shareId) {
  const target = kind === 'folder'
    ? { kind: 'folder', id: shareId, revokePath: `/api/v1/folders/${shareId}/share` }
    : { kind: 'note', id: shareId, revokePath: `/api/v1/notes/${shareId}/share` };
  // A folder link is recursive, so the confirmation says what actually stops:
  // not one page, but everything under that folder, for everyone holding the
  // URL. A generic "revoke this link?" would understate it.
  const question = target.kind === 'folder'
    ? 'Revoke this folder link? The URL will stop working immediately, for every note in that folder and its subfolders.'
    : 'Revoke this share link? The URL will stop working immediately.';
  if (!confirm(question)) return;
  try {
    const res = await api('POST', target.revokePath, { clear: true });
    if (!res || res.share_token !== null) {
      showNotification('Revoke did not take effect; the share link is still live.');
      return;
    }
    showNotification('Share link revoked.');
    // If the revoked note is currently open, clear its share state. A folder
    // share is not a note's share state, so there is nothing to clear for it.
    if (target.kind === 'note' && currentNote && currentNote.id === shareId) {
      currentNote.share_token = null;
      currentNote.expires_at = null;
      syncShareControls();
    }
    // Refresh the panel.
    await showSharedLinksModal();
  } catch (e) {
    showNotification(`Could not revoke share link: ${e.message || 'request failed'}`);
  }
}

// setShareExpiryFromPanel sets a deadline for a share identified by noteId
// (which may or may not be the currently open note). Delegates to the same
// PATCH endpoint the editor uses; the token is preserved, so existing URLs
// keep working. Refreshes the panel so the row reflects the new deadline.
async function setShareExpiryFromPanel(noteId, hours) {
  if (!Number.isFinite(hours) || hours <= 0) {
    showNotification('Deadline must be a positive number of hours.');
    return;
  }
  // Same refusal as the editor: a panel opened before the deadline passed still
  // renders a live button, and setting a deadline on an expired link revives a
  // URL its recipients have already seen 404.
  let live = true;
  try {
    const shares = await api('GET', '/api/v1/shares');
    if (Array.isArray(shares)) {
      const row = shares.filter(s => s.kind !== 'folder' && Number(s.note_id) === Number(noteId))[0];
      live = !!row && !isExpired(row.expires_at);
    }
  } catch (e) {
    live = true;
  }
  if (!live) {
    showNotification('That link has expired. Share the note again for a new link — the expired URL stays dead.');
    await showSharedLinksModal();
    return;
  }
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  try {
    const res = await api('PATCH', `/api/v1/notes/${noteId}/share`, { expires_at: expiresAt });
    if (res && res.expires_at) {
      if (currentNote && currentNote.id === noteId) {
        currentNote.expires_at = res.expires_at;
        syncShareControls();
      }
      showNotification(`Share deadline set to ${formatExpiry(res.expires_at)}.`);
      await showSharedLinksModal();
    }
  } catch (e) {
    if (await applyShareRefusal(e)) {
      // The refusal is the server's answer about a link this panel drew as live;
      // showSharedLinksModal is the re-read that brings the row up to date.
      await showSharedLinksModal();
      return;
    }
    showNotification(`Could not set deadline: ${e.message || 'request failed'}`);
  }
}

// clearShareExpiryFromPanel removes the deadline from a share by noteId,
// keeping the same token. Uses PATCH with {clear_expiry: true} — NOT
// {clear:true}, which on POST revokes. Refreshes the panel so the row
// switches from "Expires: ..." to "never".
async function clearShareExpiryFromPanel(noteId) {
  try {
    const res = await api('PATCH', `/api/v1/notes/${noteId}/share`, { clear_expiry: true });
    if (res && res.expires_at === null) {
      if (currentNote && currentNote.id === noteId) {
        currentNote.expires_at = null;
        syncShareControls();
      }
      showNotification('Share deadline removed; link has no expiry.');
      await showSharedLinksModal();
    }
  } catch (e) {
    if (await applyShareRefusal(e)) {
      await showSharedLinksModal();
      return;
    }
    showNotification(`Could not clear deadline: ${e.message || 'request failed'}`);
  }
}

// formatExpiry renders an ISO timestamp as a human-readable string.
function formatExpiry(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

// isExpired returns true when the ISO deadline is in the past. Used by both
// the editor controls and the shared-links panel to hide actions that imply
// the link still works (Revoke, Set deadline) and surface an "expired" state.
function isExpired(iso) {
  if (!iso) return false;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) && d.getTime() < Date.now();
}

// ── Folder sharing ──────────────────────────────────────────────────────────
//
// A folder share is a live, recursive link: every note in the folder and its
// subfolders is published through /f/<token>, and any note added or edited
// later appears through the same URL. There is no way to exclude one note.
// Re-sharing rotates the token and kills the old URL immediately. The
// confirmation copy in shareFolder() must say all of that, in those words,
// because a generic "share this folder?" would understate what the link does.

// FOLDER_SHARE_CONFIRMATION_COPY is the exact text shown when a user shares a
// folder that already has a live link (rotation case). Pinned here so a test
// can assert the words that make the promise: live, recursive, subfolder,
// token rotation. A later edit that weakens any of these must fail the test.
const FOLDER_SHARE_CONFIRMATION_COPY =
  'This folder already has a share link. Generating a new one replaces it, ' +
  'and the existing link stops working immediately.\n\n' +
  'A folder share is live and recursive: every note in this folder and its ' +
  'subfolders is published through the link, and any note added or edited ' +
  'later appears through the same URL. There is no way to exclude one note.';

// FOLDER_SHARE_FIRST_COPY is the text shown when a user shares a folder that
// has no link yet. Same promise, no rotation warning.
const FOLDER_SHARE_FIRST_COPY =
  'A folder share is live and recursive: every note in this folder and its ' +
  'subfolders is published through the link, and any note added or edited ' +
  'later appears through the same URL. There is no way to exclude one note.\n\n' +
  'Re-sharing this folder later will rotate the token and kill the old URL.';

// shareFolder issues or rotates a share link for the currently viewed folder.
// The confirmation copy is part of the deliverable, not decoration: it must
// say the link is live, recursive, covers subfolders, and that re-sharing
// rotates the token. The words are pinned by the test file.
async function shareFolder() {
  if (!currentFolderViewId) return;
  const folder = folders.find(f => f.id === currentFolderViewId);
  if (!folder) return;

  const existing = folderShares[currentFolderViewId];
  const hasExisting = existing && existing.share_token;
  const copy = hasExisting ? FOLDER_SHARE_CONFIRMATION_COPY : FOLDER_SHARE_FIRST_COPY;

  if (!confirm(copy)) return;

  // Offer an optional deadline, same shape as shareNote.
  const expiryInput = prompt(
    'Set a deadline for this link (hours from now), or leave empty for no expiry:',
    ''
  );
  if (expiryInput === null) return; // cancelled
  const body = {};
  if (expiryInput.trim() !== '') {
    const hours = Number(expiryInput);
    if (!Number.isFinite(hours) || hours <= 0) {
      showNotification('Deadline must be a positive number of hours.');
      return;
    }
    body.expires_at = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }

  let res;
  try {
    res = await api('POST', `/api/v1/folders/${currentFolderViewId}/share`, body);
  } catch (e) {
    // A 409 from the server (expired link) must surface the server's message
    // rather than a generic failure. The same discipline as applyShareRefusal.
    if (e && e.status === 409) {
      showNotification(e.message || 'This share link has expired. Share the folder again for a new link.');
      await refreshFolderSharesFromServer();
      return;
    }
    showNotification(`Could not create share link: ${e.message || 'request failed'}`);
    return;
  }

  if (!res || typeof res.share_token !== 'string' || res.share_token === '') {
    showNotification('Share link could not be created.');
    return;
  }

  folderShares[currentFolderViewId] = {
    share_token: res.share_token,
    expires_at: body.expires_at || null,
  };
  syncFolderShareControls();
  const url = `${location.origin}/f/${res.share_token}`;
  await copyToClipboard(url).catch(() => {});
  showNotification(`Folder share link copied: ${url}`);
}

// revokeFolderShare stops sharing the currently viewed folder. It never issues
// a token: generating one here would revoke and immediately re-publish.
async function revokeFolderShare() {
  if (!currentFolderViewId) return;
  const existing = folderShares[currentFolderViewId];
  if (!existing || !existing.share_token) return;

  if (!confirm('Revoke this folder share link? The URL will stop working immediately, for every note in that folder and its subfolders.')) return;

  let res;
  try {
    res = await api('POST', `/api/v1/folders/${currentFolderViewId}/share`, { clear: true });
  } catch (e) {
    if (e && e.status === 409) {
      showNotification(e.message || 'This share link has expired.');
      await refreshFolderSharesFromServer();
      return;
    }
    showNotification(`Could not revoke share link: ${e.message || 'request failed'}`);
    return;
  }

  if (!res || res.share_token !== null) {
    showNotification('Revoke did not take effect; the share link is still live.');
    return;
  }

  delete folderShares[currentFolderViewId];
  syncFolderShareControls();
  showNotification('Folder share link revoked.');
}

// syncFolderShareControls reflects the current folder's share state in the UI.
// Unshare is only useful when there is something to revoke, and showing it
// otherwise would invite a click that cannot do anything. On an expired link
// both controls are hidden as well — but hiding them is presentation, not
// enforcement: a tab opened before the deadline passed keeps its buttons, so
// the deadline write re-reads the share state first, and the server refuses
// a revival with 409 whatever this page believes.
function syncFolderShareControls() {
  const shareBtn = document.getElementById('folder-share-btn');
  const unshareBtn = document.getElementById('folder-unshare-btn');
  const expiryEl = document.getElementById('folder-share-expiry-info');
  const controlsEl = document.getElementById('folder-share-expiry-controls');
  const clearBtn = document.getElementById('folder-share-clear-deadline-btn');

  if (!currentFolderViewId) {
    if (shareBtn) shareBtn.hidden = true;
    if (unshareBtn) unshareBtn.hidden = true;
    if (expiryEl) expiryEl.hidden = true;
    if (controlsEl) controlsEl.hidden = true;
    return;
  }

  const existing = folderShares[currentFolderViewId];
  const hasShare = existing && existing.share_token;
  const expired = hasShare && isExpired(existing.expires_at);

  if (shareBtn) shareBtn.hidden = hasShare && !expired;
  if (unshareBtn) unshareBtn.hidden = !hasShare || expired;

  if (expiryEl) {
    if (hasShare) {
      if (existing.expires_at) {
        if (expired) {
          expiryEl.textContent = `Expired: ${formatExpiry(existing.expires_at)}`;
        } else {
          expiryEl.textContent = `Expires: ${formatExpiry(existing.expires_at)}`;
        }
        expiryEl.hidden = false;
      } else {
        expiryEl.textContent = 'No expiry';
        expiryEl.hidden = false;
      }
      if (controlsEl) controlsEl.hidden = expired;
      if (clearBtn) clearBtn.disabled = !existing.expires_at;
    } else {
      expiryEl.hidden = true;
      if (controlsEl) controlsEl.hidden = true;
    }
  }
}

// setFolderShareExpiry changes the deadline of the current folder's share link
// without rotating its token, so URLs already handed out keep working.
async function setFolderShareExpiry(hours) {
  if (!currentFolderViewId) return;
  const existing = folderShares[currentFolderViewId];
  if (!existing || !existing.share_token) return;
  if (!Number.isFinite(hours) || hours <= 0) {
    showNotification('Deadline must be a positive number of hours.');
    return;
  }
  // A deadline edit must never revive a link that has already expired. The
  // server refuses that with 409, and it is the authority: this pre-check
  // only saves the round trip in the common case.
  let live = true;
  try {
    const shares = await api('GET', '/api/v1/shares');
    if (Array.isArray(shares)) {
      const row = shares.filter(s => s.kind === 'folder' && Number(s.folder_id) === Number(currentFolderViewId))[0];
      live = !!row && !isExpired(row.expires_at);
    }
  } catch (e) {
    live = true; // a failed refresh must not lock the user out of their own link
  }
  if (!live) {
    showNotification('This folder link has expired. Share the folder again for a new link — the expired URL stays dead.');
    syncFolderShareControls();
    return;
  }
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  try {
    const res = await api('PATCH', `/api/v1/folders/${currentFolderViewId}/share`, { expires_at: expiresAt });
    if (res && res.expires_at) {
      existing.expires_at = res.expires_at;
      syncFolderShareControls();
      showNotification(`Folder share deadline set to ${formatExpiry(res.expires_at)}.`);
    }
  } catch (e) {
    if (e && e.status === 409) {
      showNotification(e.message || 'This folder share link has expired. Share the folder again for a new link.');
      await refreshFolderSharesFromServer();
      return;
    }
    showNotification(`Could not set deadline: ${e.message || 'request failed'}`);
  }
}

// clearFolderShareExpiry removes the deadline from the current folder's share
// link, making it immortal again. Uses PATCH with clear_expiry: true — NOT
// {clear:true}, which on POST means revoke.
async function clearFolderShareExpiry() {
  if (!currentFolderViewId) return;
  const existing = folderShares[currentFolderViewId];
  if (!existing || !existing.share_token) return;
  try {
    const res = await api('PATCH', `/api/v1/folders/${currentFolderViewId}/share`, { clear_expiry: true });
    if (res && res.expires_at === null) {
      existing.expires_at = null;
      syncFolderShareControls();
      showNotification('Folder share deadline removed; link has no expiry.');
    }
  } catch (e) {
    if (e && e.status === 409) {
      showNotification(e.message || 'This folder share link has expired.');
      await refreshFolderSharesFromServer();
      return;
    }
    showNotification(`Could not clear deadline: ${e.message || 'request failed'}`);
  }
}

// refreshFolderSharesFromServer re-reads GET /api/v1/shares and updates the
// folderShares map with the server's current state for all folders. Called
// after share/revoke operations and on 409 refusals to resync the UI.
async function refreshFolderSharesFromServer() {
  try {
    const shares = await api('GET', '/api/v1/shares');
    if (!Array.isArray(shares)) return;
    // Build a fresh map from the server's answer. A folder absent from the
    // list has no share link; a folder present carries its current state.
    const newMap = {};
    for (const s of shares) {
      if (s.kind === 'folder' && s.folder_id != null) {
        newMap[Number(s.folder_id)] = {
          share_token: s.token_prefix ? 'present' : null,
          expires_at: s.expires_at || null,
          last_viewed_at: s.last_viewed_at || null,
        };
      }
    }
    folderShares = newMap;
    syncFolderShareControls();
  } catch (_) {
    // Best effort: a failed refresh leaves the UI as it was.
  }
}

// ── Note deletion ───────────────────────────────────────────────────────────
async function deleteNote(noteId, title) {
  if (!confirm(`Delete "${title}"?\n\nThis cannot be undone.`)) return;
  await api('DELETE', `/api/v1/notes/${noteId}`);
  if (currentNote && currentNote.id === noteId) {
    currentNote = null;
    applyMainPane(resolveMainPane({ boardOpen: boardViewActive }));
    history.pushState(null, '', '/');
  }
  // Remove the note from local state so the tree re-renders immediately.
  rootNotes = rootNotes.filter(n => n.id !== noteId);
  for (const fid of Object.keys(notesByFolder)) {
    notesByFolder[fid] = notesByFolder[fid].filter(n => n.id !== noteId);
  }
  await loadFolderTree();
}

// ── Conflict resolution ─────────────────────────────────────────────────────
function showConflictModal() {
  document.getElementById('conflict-modal').style.display = 'flex';
}

async function resolveConflict(action) {
  document.getElementById('conflict-modal').style.display = 'none';
  if (!currentNote) return;

  if (action === 'discard') {
    // Reload from server.
    await openNote(currentNote.id);
  } else {
    // Overwrite: fetch current server hash then force-save.
    const serverNote = await api('GET', `/api/v1/notes/${currentNote.id}`);
    currentNote.content_hash = serverNote.content_hash;
    await autoSave();
  }
}

// ── Notifications ──────────────────────────────────────────────────────────
let notifTimer = null;

function showNotification(msg, isError = false) {
  const el = document.getElementById('notification');
  el.textContent = msg;
  el.className = isError ? 'error' : '';
  el.style.display = 'block';
  clearTimeout(notifTimer);
  notifTimer = setTimeout(() => { el.style.display = 'none'; }, 4000);
}

// ── API helper ─────────────────────────────────────────────────────────────
//
// The CSRF token is per-SESSION, not per-tab, so every tab of a session holds
// the same one and anything that rotates it leaves the others stale. The bare
// 403 that came back for a stale token was indistinguishable from "you are not
// allowed", so the edit was lost silently.
//
// The fix has two halves:
//   - server: GET /api/v1/csrf is a read and no longer rotates — it returns
//     the session's current token while that is valid, and token rejections
//     carry {"code":"csrf_invalid"} next to the existing 403
//     (internal/security/csrf.go). The check itself is unchanged; only the
//     failure became tellable apart.
//   - here: on exactly that marker, refetch the token once and replay the
//     request once. Any other 403 is left alone.
//
// With the read idempotent there is one cause of staleness left — a session
// change, i.e. login or logout in another tab — and it surfaces as exactly the
// 403 above. That is why the old focus refresh is gone: it refetched whenever
// the cached token was older than CSRF_MAX_AGE_MS, which against a stable read
// would hand back the same token almost every time, and the replay path
// already covers the one case it was guessing at. The listener, the constant
// and its clock went with it rather than being left wired to nothing.
//
// Why replaying is safe even for POST (a retried create must not duplicate a
// note): the CSRF check runs in MIDDLEWARE, before the handler, so a rejected
// request never executed any write — nothing was created, nothing to undo. If
// a route ever validated CSRF *after* touching storage, this reasoning breaks
// and the replay would have to be dropped for it; router.go currently applies
// csrfMW ahead of every handler.
const CSRF_ERROR_CODE = 'csrf_invalid';

// refreshCSRFToken fetches and stores a fresh token. Deliberately not built on
// api(): the 403 replay path calls this, and it must not be able to recurse.
async function refreshCSRFToken() {
  const res = await fetch('/api/v1/csrf', { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`csrf refresh failed: HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !data.csrf_token) throw new Error('csrf refresh: no token in response');
  csrfToken = data.csrf_token;
  return data.csrf_token;
}

// api() is the only way the app talks to the API: it attaches the CSRF token
// to mutations, replays a stale-token rejection once, and centralises the
// session-expired 401. Every write path belongs here — including multipart
// uploads, which is why a FormData body is passed through untouched below.
async function api(method, path, body) {
  const mutating = method !== 'GET' && method !== 'HEAD';

  // A FormData body must reach fetch as-is with no Content-Type: the browser
  // sets multipart/form-data together with the boundary it generated, and a
  // JSON.stringify or a hand-set header would corrupt the upload. Detecting it
  // here is what lets the import modal use api() — and therefore the replay —
  // instead of keeping its own fetch with its own copy of the retry.
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  const send = () => {
    const opts = {
      method,
      headers: {},
      credentials: 'same-origin',
    };
    if (csrfToken && mutating) {
      opts.headers['X-CSRF-Token'] = csrfToken;
    }
    if (isFormData) {
      opts.body = body;
    } else {
      opts.headers['Content-Type'] = 'application/json';
      if (body !== undefined) {
        opts.body = JSON.stringify(body);
      }
    }
    return fetch(path, opts);
  };

  const readBody = async (res) => {
    try { return await res.json(); } catch { return {}; }
  };

  let res = await send();
  let data = await readBody(res);

  // Stale-token recovery: one refetch, one replay, and only for the marked
  // rejection. A 403 without the code is never retried, and neither is a
  // second failure — the retry is attempted once per api() call, so there is
  // no loop to guard beyond this block.
  if (res.status === 403 && data && data.code === CSRF_ERROR_CODE && mutating) {
    try {
      await refreshCSRFToken();
      res = await send();
      data = await readBody(res);
    } catch (_) {
      // Refresh failed (offline, session gone). Fall through and report the
      // original rejection — a "csrf refresh failed" message would hide why.
    }
  }

  // A 401 on any request once the user is logged in means the login session
  // has died (7-day TTL elapsed, server-side logout, or the cookie was
  // cleared). Surface it loudly here, centrally, so every caller is covered —
  // autosave, title/tag edits, folder ops — instead of each one silently
  // swallowing the error. Guarded on currentUser so a failed login attempt
  // (also a 401) does not trip the banner. See handleSessionExpired.
  if (shouldExpireSession(res.status, currentUser, sessionExpired)) {
    handleSessionExpired();
  }

  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}


// ── Account / API tokens ───────────────────────────────────────────────────
let _newTokenValue = '';
let _editingTokenId = null;

async function showAccountModal() {
  const endpoint = location.origin + '/mcp';
  document.getElementById('mcp-endpoint').textContent = endpoint;
  document.getElementById('mcp-endpoint-owui').textContent = endpoint;
  document.getElementById('mcp-snippet-claude').textContent =
    JSON.stringify({ mcpServers: { thornotes: { url: endpoint, headers: { Authorization: 'Bearer <your-token>' } } } }, null, 2);
  document.getElementById('token-reveal-area').style.display = 'none';
  document.getElementById('new-token-name').value = '';
  _newTokenValue = '';
  // Reset the create-form folder permissions picker.
  const detailsEl = document.getElementById('new-token-perms-details');
  if (detailsEl) detailsEl.open = false;
  // Pull the latest folder tree so newly created folders show up in the
  // picker without requiring a page reload.
  await loadFolderTree().catch(() => {});
  renderFolderPermsList('new-token-perms-list', []);
  // Show the modal immediately for instant feedback; tokens load async below.
  document.getElementById('account-modal').style.display = 'flex';
  await refreshTokenList();
}

// renderFolderPermsList paints a checkbox+select row per folder plus a "root"
// row into containerId. Existing permissions are preselected so the control
// round-trips without data loss.
function renderFolderPermsList(containerId, existingPerms) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const existing = new Map();
  for (const p of existingPerms || []) {
    const key = p.folder_id == null ? 'root' : String(p.folder_id);
    existing.set(key, p.permission);
  }

  // Build rendered path first, then sort by that path so the picker reads
  // top-down alphabetically — "Work" appears before "Work / Projects" which
  // appears before "Xylophone". Sorting by raw folder name (the old behavior)
  // interleaved nested children with unrelated top-level folders.
  const folderRows = (folders || []).map(f => ({ id: String(f.id), name: buildFolderPath(f) }));
  folderRows.sort((a, b) => a.name.localeCompare(b.name));
  const rows = [{ id: 'root', name: '/ (root, unfiled notes)' }].concat(folderRows);

  let html = '';
  // Unique suffix so the same container can be rendered twice on the page
  // (create form + edit modal) without colliding checkbox IDs.
  const idBase = containerId + '-';
  for (const row of rows) {
    const saved = existing.get(row.id);
    const checked = saved ? 'checked' : '';
    const permValue = saved || 'read';
    const cbId = idBase + row.id;
    html += `<div class="token-perms-row">
      <input type="checkbox" id="${esc(cbId)}" data-perm-row="${esc(row.id)}" ${checked}>
      <label for="${esc(cbId)}" data-perm-label="${esc(row.id)}">${esc(row.name)}</label>
      <select data-perm-select="${esc(row.id)}" ${saved ? '' : 'disabled'}>
        <option value="read" ${permValue === 'read' ? 'selected' : ''}>read</option>
        <option value="write" ${permValue === 'write' ? 'selected' : ''}>write</option>
      </select>
    </div>`;
  }
  el.innerHTML = html;

  // Using onchange (not addEventListener) so re-rendering into the same
  // container doesn't stack duplicate handlers.
  el.onchange = function(e) {
    if (e.target.matches('input[type="checkbox"][data-perm-row]')) {
      const id = e.target.dataset.permRow;
      const select = el.querySelector(`select[data-perm-select="${CSS.escape(id)}"]`);
      if (select) select.disabled = !e.target.checked;
    }
  };
}

// buildFolderPath walks parent_id to render "Parent/Child" paths in the picker.
function buildFolderPath(f) {
  const segments = [f.name];
  let pid = f.parent_id;
  const guard = 64;
  for (let i = 0; i < guard && pid != null; i++) {
    const parent = folders.find(p => p.id === pid);
    if (!parent) break;
    segments.unshift(parent.name);
    pid = parent.parent_id;
  }
  return segments.join(' / ');
}

// collectPermsFromList reads the current picker state and returns the
// folder_permissions array to send to the API.
function collectPermsFromList(containerId) {
  const el = document.getElementById(containerId);
  if (!el) return [];
  const out = [];
  el.querySelectorAll('input[type="checkbox"][data-perm-row]').forEach(cb => {
    if (!cb.checked) return;
    const id = cb.dataset.permRow;
    const select = el.querySelector(`select[data-perm-select="${CSS.escape(id)}"]`);
    const permission = select ? select.value : 'read';
    out.push({
      folder_id: id === 'root' ? null : Number(id),
      permission,
    });
  });
  return out;
}

function closeAccountModal() {
  document.getElementById('account-modal').style.display = 'none';
}

let _cachedTokens = [];

async function refreshTokenList() {
  const tokens = await api('GET', '/api/v1/account/tokens').catch(() => []);
  _cachedTokens = tokens || [];
  const el = document.getElementById('token-list');
  if (!tokens || tokens.length === 0) {
    el.innerHTML = '<div style="font-size:12px;color:#aaa;padding:6px 0;">No tokens yet.</div>';
    return;
  }
  let html = '';
  for (const t of tokens) {
    const created = new Date(t.created_at).toLocaleDateString();
    const used = t.last_used_at ? new Date(t.last_used_at).toLocaleDateString() : 'never';
    const scope = t.scope || 'readwrite';
    const scopeLabel = scope === 'read' ? 'Read only' : 'Read+Write';
    const perms = t.folder_permissions || [];
    const scopedBadge = perms.length > 0
      ? `<span class="token-scope-badge scoped" title="Folder-scoped">${perms.length} folder${perms.length === 1 ? '' : 's'}</span>`
      : '';
    html += `<div class="token-item">
      <div class="token-item-info">
        <span class="token-name">${esc(t.name)}<span class="token-scope-badge ${esc(scope)}">${scopeLabel}</span>${scopedBadge}</span>
        <span class="token-meta">
          <span class="token-prefix" title="Token prefix">${esc(t.prefix)}…</span>
          <span class="token-date">created ${created} · used ${used}</span>
        </span>
      </div>
      <div class="token-item-actions">
        <button class="token-revoke" data-action="edit-token-perms" data-token-id="${t.id}">Permissions</button>
        <button class="token-revoke" data-action="revoke-token" data-token-id="${t.id}">Revoke</button>
      </div>
    </div>`;
  }
  el.innerHTML = html;
}

async function createToken() {
  const name = document.getElementById('new-token-name').value.trim() || 'Default';
  const scope = document.getElementById('new-token-scope').value || 'readwrite';
  const folder_permissions = collectPermsFromList('new-token-perms-list');
  try {
    const token = await api('POST', '/api/v1/account/tokens', { name, scope, folder_permissions });
    _newTokenValue = token.token;
    document.getElementById('token-reveal-value').textContent = token.token;
    document.getElementById('token-reveal-area').style.display = '';
    document.getElementById('new-token-name').value = '';
    document.getElementById('new-token-perms-details').open = false;
    renderFolderPermsList('new-token-perms-list', []);
    await refreshTokenList();
  } catch (e) {
    showNotification(e.message || 'Failed to create token', true);
  }
}

async function openTokenPermsModal(tokenId) {
  const token = _cachedTokens.find(t => t.id === tokenId);
  _editingTokenId = tokenId;
  const nameInput = document.getElementById('edit-token-name');
  if (nameInput) nameInput.value = (token && token.name) || '';
  const scopeSel = document.getElementById('edit-token-scope');
  if (scopeSel) scopeSel.value = (token && token.scope) || 'readwrite';
  // Pull the latest folder tree so the picker reflects any folders created
  // after the Account modal was first opened.
  await loadFolderTree().catch(() => {});
  renderFolderPermsList('edit-token-perms-list', token ? (token.folder_permissions || []) : []);
  document.getElementById('token-perms-error').textContent = '';
  document.getElementById('token-perms-modal').style.display = 'flex';
}

function closeTokenPermsModal() {
  document.getElementById('token-perms-modal').style.display = 'none';
  _editingTokenId = null;
}

async function saveTokenPerms() {
  if (_editingTokenId == null) return;
  const folder_permissions = collectPermsFromList('edit-token-perms-list');
  const scope = document.getElementById('edit-token-scope').value || 'readwrite';
  const name = (document.getElementById('edit-token-name').value || '').trim();
  const errEl = document.getElementById('token-perms-error');
  errEl.textContent = '';
  if (!name) {
    errEl.textContent = 'Name is required';
    return;
  }
  try {
    await api('PUT', `/api/v1/account/tokens/${_editingTokenId}/permissions`, { name, scope, folder_permissions });
    closeTokenPermsModal();
    await refreshTokenList();
  } catch (e) {
    errEl.textContent = e.message || 'Failed to save token';
  }
}

async function revokeToken(id) {
  if (!confirm('Revoke this token? Any clients using it will lose access.')) return;
  await api('DELETE', `/api/v1/account/tokens/${id}`).catch(() => {});
  if (_newTokenValue) {
    document.getElementById('token-reveal-area').style.display = 'none';
    _newTokenValue = '';
  }
  await refreshTokenList();
}

async function copyNewToken() {
  if (!_newTokenValue) return;
  await copyToClipboard(_newTokenValue).catch(() => {});
  showNotification('Token copied to clipboard');
}

// ── Journals ───────────────────────────────────────────────────────────────
async function loadJournals() {
  try {
    journals = await api('GET', '/api/v1/journals');
  } catch {
    journals = [];
  }
  renderJournalSection();
}

function renderJournalSection() {
  const section = document.getElementById('journal-section');
  const picker = document.getElementById('journal-picker');
  const sel = document.getElementById('journal-select');

  if (!section) return;

  if (journals.length === 0) {
    // Show the section with just the manage button (prompts creation).
    section.style.display = '';
    picker.style.display = 'none';
    return;
  }

  section.style.display = '';

  if (journals.length > 1) {
    sel.innerHTML = journals.map(j => `<option value="${j.id}">${esc(j.name)}</option>`).join('');
    picker.style.display = '';
  } else {
    picker.style.display = 'none';
  }
}

// resetJournalEditorMode leaves journal-entry mode: the title/tags inputs go
// back to being editable note fields.
function resetJournalEditorMode() {
  journalEntry = null;
  const titleEl = document.getElementById('note-title');
  const tagsEl = document.getElementById('note-tags');
  if (titleEl) titleEl.readOnly = false;
  if (tagsEl) tagsEl.disabled = false;
}

// openJournalEntry shows one day's journal entry in the editor. A journal
// entry is not a note: it has no note id, and its autosave goes to
// PUT /api/v1/journals/:id/entries/:date instead of the notes API.
async function openJournalEntry(entry) {
  journalEntry = {
    journalId: entry.journal_id,
    journalName: entry.journal_name,
    date: entry.date,
  };
  await openNote({
    _journal: true,
    id: null,
    title: `${entry.journal_name} \u2014 ${entry.date}`,
    content: entry.content,
    tags: [],
    disk_path: `_journals/${entry.journal_id}.md`,
    content_hash: null,
    share_token: null,
  });
  const titleEl = document.getElementById('note-title');
  const tagsEl = document.getElementById('note-tags');
  if (titleEl) titleEl.readOnly = true;
  if (tagsEl) tagsEl.disabled = true;
}

async function openTodayJournal() {
  if (journals.length === 0) {
    showManageJournalsModal();
    return;
  }

  let journalId;
  if (journals.length === 1) {
    journalId = journals[0].id;
  } else {
    const sel = document.getElementById('journal-select');
    journalId = sel.value;
  }

  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const entry = await api('GET', `/api/v1/journals/${encodeURIComponent(journalId)}/today?tz=${encodeURIComponent(tz)}`);
    await openJournalEntry(entry);
  } catch (e) {
    showNotification(e.message || 'Could not open today\'s journal entry', true);
  }
}

// ensureFolderLoaded walks up the folder tree to make sure all ancestor folders
// are expanded so the note is visible in the sidebar.
async function ensureFolderLoaded(folderId) {
  // Find all ancestor folder IDs.
  const ancestors = [];
  let id = folderId;
  while (id) {
    const f = folders.find(f => f.id === id);
    if (!f) break;
    ancestors.unshift(id);
    id = f.parent_id;
  }
  // Load notes for each ancestor folder (innermost last so tree renders correctly).
  for (const aid of ancestors) {
    if (!loadedFolderIds.has(aid)) {
      const items = await api('GET', `/api/v1/folders/${aid}/notes`).catch(() => []);
      notesByFolder[aid] = items || [];
      loadedFolderIds.add(aid);
    }
  }
}

function showManageJournalsModal() {
  document.getElementById('journal-error').textContent = '';
  document.getElementById('new-journal-name').value = '';
  renderJournalList();
  document.getElementById('manage-journals-modal').style.display = 'flex';
}

function closeManageJournalsModal() {
  document.getElementById('manage-journals-modal').style.display = 'none';
}

function renderJournalList() {
  const list = document.getElementById('journal-list');
  if (journals.length === 0) {
    list.innerHTML = '<p style="font-size:12px;color:#aaa;padding:4px 0">No journals yet. Create one below.</p>';
    return;
  }
  list.innerHTML = journals.map(j =>
    `<div class="journal-item">
       <span class="journal-item-name">${esc(j.name)}</span>
       <button class="journal-delete-btn" data-journal-id="${j.id}">Remove</button>
     </div>`
  ).join('');
}

async function submitNewJournal() {
  const name = document.getElementById('new-journal-name').value.trim();
  document.getElementById('journal-error').textContent = '';
  if (!name) return;
  try {
    const journal = await api('POST', '/api/v1/journals', { name });
    journals.push(journal);
    document.getElementById('new-journal-name').value = '';
    renderJournalList();
    renderJournalSection();
  } catch (e) {
    document.getElementById('journal-error').textContent = e.message || 'Failed to create journal';
  }
}

async function deleteJournal(id) {
  if (!confirm('Remove this journal? Its file and all its entries are deleted.')) return;
  try {
    await api('DELETE', `/api/v1/journals/${encodeURIComponent(id)}`);
    if (journalEntry && journalEntry.journalId === id) resetJournalEditorMode();
    journals = journals.filter(j => j.id !== id);
    renderJournalList();
    renderJournalSection();
  } catch (e) {
    showNotification(e.message || 'Failed to remove journal', true);
  }
}

// ── Version History ────────────────────────────────────────────────────────
let _historyEntries = [];
let _selectedHistorySha = null;

async function openHistoryModal() {
  if (!currentNote) return;
  _historyEntries = [];
  _selectedHistorySha = null;
  document.getElementById('history-modal-title').textContent = 'Version History';
  document.getElementById('history-list').innerHTML = '<div style="font-size:12px;color:#aaa;padding:12px;">Loading…</div>';
  document.getElementById('history-preview').innerHTML = '<div class="history-preview-empty">Select a version to preview</div>';
  document.getElementById('history-restore-btn').disabled = true;
  document.getElementById('history-modal').style.display = 'flex';

  try {
    const data = await api('GET', `/api/v1/notes/${currentNote.id}/history?limit=50`);
    _historyEntries = data || [];
    renderHistoryList();
  } catch (e) {
    if (e.status === 501) {
      document.getElementById('history-list').innerHTML = '';
      document.getElementById('history-preview').innerHTML =
        '<div class="history-not-available">Version history is not enabled on this server.<br><br>' +
        'Start thornotes with <code>--enable-git-history</code> to record changes.</div>';
    } else {
      document.getElementById('history-list').innerHTML =
        `<div style="font-size:12px;color:#c00;padding:12px;">${esc(e.message || 'Failed to load history')}</div>`;
    }
  }
}

function renderHistoryList() {
  const el = document.getElementById('history-list');
  if (_historyEntries.length === 0) {
    el.innerHTML = '<div style="font-size:12px;color:#aaa;padding:12px;">No history yet. Save the note to create a snapshot.</div>';
    return;
  }
  el.innerHTML = _historyEntries.map(entry => `
    <div class="history-entry" data-sha="${esc(entry.sha)}">
      <div class="history-entry-time">${esc(formatHistoryTime(entry.timestamp))}</div>
      <div class="history-entry-sha">${esc(entry.sha.slice(0, 8))}</div>
    </div>
  `).join('');
}

function formatHistoryTime(ts) {
  const d = new Date(ts);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

async function selectHistoryEntry(sha) {
  _selectedHistorySha = sha;
  document.querySelectorAll('.history-entry').forEach(el => {
    el.classList.toggle('active', el.dataset.sha === sha);
  });
  document.getElementById('history-restore-btn').disabled = true;
  document.getElementById('history-preview').innerHTML = '<div class="history-preview-empty">Loading…</div>';

  try {
    const data = await api('GET', `/api/v1/notes/${currentNote.id}/history/${encodeURIComponent(sha)}`);
    document.getElementById('history-preview').innerHTML =
      `<pre class="history-preview-content">${esc(data.content || '')}</pre>`;
    document.getElementById('history-restore-btn').disabled = false;
  } catch (e) {
    document.getElementById('history-preview').innerHTML =
      `<div class="history-preview-empty">${esc(e.message || 'Failed to load version')}</div>`;
  }
}

async function restoreHistoryVersion() {
  if (!currentNote || !_selectedHistorySha) return;
  if (!confirm('Restore this version? Your current content will be replaced.')) return;

  try {
    const res = await api('POST', `/api/v1/notes/${currentNote.id}/history/${encodeURIComponent(_selectedHistorySha)}/restore`, {
      content_hash: currentNote.content_hash,
    });
    currentNote.content_hash = res.content_hash;
    editor.setValue(res.content);
    closeHistoryModal();
    showNotification('Note restored to selected version');
  } catch (e) {
    if (e.status === 409) {
      showNotification('Conflict: note was modified. Reload and try again.', true);
    } else {
      showNotification(e.message || 'Failed to restore version', true);
    }
  }
}

function closeHistoryModal() {
  document.getElementById('history-modal').style.display = 'none';
  _historyEntries = [];
  _selectedHistorySha = null;
}

// ── Utils ──────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// ── Settings modal ─────────────────────────────────────────────────────────
function openSettings() {
  const overlay = document.getElementById('settings-modal');
  overlay.style.display = 'flex';
  const sel = document.getElementById('theme-select');
  let saved; try { saved = localStorage.getItem('theme'); } catch(e) {}
  if (sel) sel.value = VALID_THEMES.indexOf(saved) !== -1 ? saved : 'auto';
  const acToggle = document.getElementById('auto-collapse-toggle');
  if (acToggle) acToggle.checked = localStorage.getItem('autoCollapse') !== 'false';
  const viewSel = document.getElementById('default-note-view-select');
  if (viewSel) viewSel.value = localStorage.getItem('defaultNoteView') || 'editor';
  const lintToggle = document.getElementById('auto-lint-toggle');
  if (lintToggle) lintToggle.checked = localStorage.getItem('autoLint') === 'true';
}
function closeSettings() {
  document.getElementById('settings-modal').style.display = 'none';
}

// ── Auto-collapse sidebar ──────────────────────────────────────────────────
let _autoCollapseTimer = null;
function _resetAutoCollapseTimer() {
  if (localStorage.getItem('autoCollapse') === 'false') return;
  if (_autoCollapseTimer) clearTimeout(_autoCollapseTimer);
  _autoCollapseTimer = setTimeout(function() {
    if (localStorage.getItem('autoCollapse') === 'false') return;
    if (loadedFolderIds.size > 0) {
      loadedFolderIds = new Set();
      renderTree();
    }
  }, 30000);
}
['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(function(evt) {
  document.addEventListener(evt, _resetAutoCollapseTimer, { passive: true });
});
_resetAutoCollapseTimer();

// ── Event bindings (replaces inline onclick/onchange/oninput attrs) ─────────
// Auth.
// Register-form wirings use optional chaining because init() removes the
// register form + link entirely from the DOM on closed instances. The
// elements are gone by the time event handlers would matter; the IDs simply
// resolve to null and the wirings no-op.
document.getElementById('login-btn').addEventListener('click', login);
document.getElementById('login-username').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
document.getElementById('login-password').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
document.getElementById('show-register-link')?.addEventListener('click', showRegister);
document.getElementById('register-btn')?.addEventListener('click', register);
document.getElementById('reg-username')?.addEventListener('keydown', e => { if (e.key === 'Enter') register(); });
document.getElementById('reg-password')?.addEventListener('keydown', e => { if (e.key === 'Enter') register(); });
document.getElementById('show-login-link')?.addEventListener('click', showLogin);

// Topbar
document.querySelector('.topbar-menu-btn').addEventListener('click', toggleSidebar);

// Desktop sidebar collapse toggle lives in the sidebar footer. Safe-guarded
// with optional chaining so the page still boots if the element is missing.
(function() {
  const btn = document.getElementById('sidebar-collapse-btn');
  if (btn) btn.addEventListener('click', toggleSidebarCollapse);
})();

// User menu dropdown
(function() {
  const menu = document.getElementById('user-menu');
  const trigger = document.getElementById('user-menu-trigger');
  const dropdown = document.getElementById('user-menu-dropdown');
  function closeMenu() {
    dropdown.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
  }
  trigger.addEventListener('click', function() {
    const isOpen = dropdown.classList.contains('open');
    dropdown.classList.toggle('open', !isOpen);
    trigger.setAttribute('aria-expanded', String(!isOpen));
  });
  // Close after any menu item is activated
  dropdown.addEventListener('click', closeMenu);
  // Close when clicking outside the whole menu
  document.addEventListener('click', function(e) {
    if (!menu.contains(e.target)) closeMenu();
  });
})();

document.getElementById('settings-btn').addEventListener('click', openSettings);
document.getElementById('account-btn').addEventListener('click', showAccountModal);
document.getElementById('logout-btn').addEventListener('click', logout);

// Sidebar
document.getElementById('sidebar-overlay').addEventListener('click', closeSidebar);
document.getElementById('create-note-btn').addEventListener('click', promptCreateNote);
document.getElementById('create-folder-btn').addEventListener('click', promptCreateFolder);
document.getElementById('search-input').addEventListener('input', function() { onSearch(this.value); });
document.querySelector('.journal-today-btn').addEventListener('click', openTodayJournal);
document.querySelector('.journal-manage-btn').addEventListener('click', showManageJournalsModal);

// Editor
document.getElementById('note-title').addEventListener('change', onTitleChange);
document.getElementById('note-tags').addEventListener('change', onTagsChange);
document.querySelector('.share-btn').addEventListener('click', shareNote);
document.querySelector('.unshare-btn').addEventListener('click', revokeShare);

// Folder share controls in the folder view header.
(function() {
  const shareBtn = document.getElementById('folder-share-btn');
  const unshareBtn = document.getElementById('folder-unshare-btn');
  const deadlineBtn = document.getElementById('folder-share-set-deadline-btn');
  const clearDeadlineBtn = document.getElementById('folder-share-clear-deadline-btn');
  if (shareBtn) shareBtn.addEventListener('click', shareFolder);
  if (unshareBtn) unshareBtn.addEventListener('click', revokeFolderShare);
  if (deadlineBtn) deadlineBtn.addEventListener('click', function() {
    const input = prompt('Deadline in hours from now (e.g. 24, 168 for a week):');
    if (input === null) return;
    const hours = Number(input);
    if (!Number.isFinite(hours) || hours <= 0) {
      showNotification('Deadline must be a positive number of hours.');
      return;
    }
    setFolderShareExpiry(hours);
  });
  if (clearDeadlineBtn) clearDeadlineBtn.addEventListener('click', clearFolderShareExpiry);
})();

// Shared links panel: button in sidebar toolbar opens the modal.
(function() {
  const btn = document.getElementById('shared-links-btn');
  if (btn) btn.addEventListener('click', showSharedLinksModal);
  const closeBtn = document.getElementById('shared-links-close-btn');
  if (closeBtn) closeBtn.addEventListener('click', closeSharedLinksModal);
  // Delegate action clicks inside the modal. Each button carries
  // data-action="set-deadline" | "clear-deadline" | "revoke", a data-kind
  // ("note" | "folder"), and the id that kind's revoke route takes: data-note-id
  // for a note row, data-folder-id for a folder row. The kind decides both the
  // id and the route — a folder link revoked through the note route would answer
  // 404 and leave the link live.
  const list = document.getElementById('shared-links-list');
  if (list) {
    list.addEventListener('click', function(e) {
      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const kind = actionBtn.dataset.kind === 'folder' ? 'folder' : 'note';
      const shareId = Number(kind === 'folder' ? actionBtn.dataset.folderId : actionBtn.dataset.noteId);
      if (!shareId) return;
      const action = actionBtn.dataset.action;
      if (action === 'revoke') {
        revokeShareFromPanel(kind, shareId);
      } else if (action === 'set-deadline') {
        // Deadlines are a note-link control: a folder's deadline is set on the
        // folder's own share control, and PATCH /notes/:id/share takes a note id.
        if (kind !== 'note') return;
        // prompt() is the same shape as the one shareNote uses at share time;
        // keeps the UI consistent and avoids a new modal for a one-shot input.
        const input = prompt('Deadline in hours from now (e.g. 24, 168 for a week):');
        if (input === null) return; // cancelled
        const hours = Number(input);
        setShareExpiryFromPanel(shareId, hours);
      } else if (action === 'clear-deadline') {
        if (kind !== 'note') return;
        clearShareExpiryFromPanel(shareId);
      }
    });
  }
  // Close modal on overlay click.
  const modal = document.getElementById('shared-links-modal');
  if (modal) {
    modal.addEventListener('click', function(e) {
      if (e.target === this) closeSharedLinksModal();
    });
  }
  // Escape closes the panel — matches the keyboard-exit contract the other
  // modals (new-note, new-folder, journals) already honour. Listened at
  // document level because the panel has no text inputs to scope it to.
  document.addEventListener('keydown', function(e) {
    if (e.key !== 'Escape') return;
    const m = document.getElementById('shared-links-modal');
    if (m && m.style.display !== 'none') closeSharedLinksModal();
  });
})();

// Editor share-expiry controls: Deadline sets/changes the deadline, No expiry
// clears it. Both delegate to the existing setShareExpiry/clearShareExpiry
// functions rather than re-implementing the request bodies.
(function() {
  const setBtn = document.getElementById('share-set-deadline-btn');
  if (setBtn) {
    setBtn.addEventListener('click', function() {
      const input = prompt('Deadline in hours from now (e.g. 24, 168 for a week):');
      if (input === null) return;
      const hours = Number(input);
      setShareExpiry(hours);
    });
  }
  const clearBtn = document.getElementById('share-clear-deadline-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', function() {
      clearShareExpiry();
    });
  }
})();

// Conflict modal
document.getElementById('conflict-discard-btn').addEventListener('click', function() { resolveConflict('discard'); });
document.getElementById('conflict-overwrite-btn').addEventListener('click', function() { resolveConflict('overwrite'); });

// New note modal
document.getElementById('new-note-modal').addEventListener('click', function(e) { if (e.target === this) closeNewNoteModal(); });
document.getElementById('new-note-title').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') submitNewNote();
  if (e.key === 'Escape') closeNewNoteModal();
});
document.getElementById('new-note-folder').addEventListener('keydown', function(e) { if (e.key === 'Escape') closeNewNoteModal(); });
document.getElementById('new-note-cancel-btn').addEventListener('click', closeNewNoteModal);
document.getElementById('new-note-submit-btn').addEventListener('click', submitNewNote);

// New folder modal
document.getElementById('new-folder-modal').addEventListener('click', function(e) { if (e.target === this) closeNewFolderModal(); });
document.getElementById('new-folder-name').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') submitNewFolder();
  if (e.key === 'Escape') closeNewFolderModal();
});
document.getElementById('new-folder-parent').addEventListener('keydown', function(e) { if (e.key === 'Escape') closeNewFolderModal(); });
document.getElementById('new-folder-cancel-btn').addEventListener('click', closeNewFolderModal);
document.getElementById('new-folder-submit-btn').addEventListener('click', submitNewFolder);

// Account modal
document.getElementById('account-modal').addEventListener('click', function(e) { if (e.target === this) closeAccountModal(); });
document.querySelector('.token-copy-btn').addEventListener('click', copyNewToken);
document.getElementById('mcp-copy-claude').addEventListener('click', function() {
  const text = document.getElementById('mcp-snippet-claude').textContent;
  copyToClipboard(text).then(() => showNotification('Config copied to clipboard')).catch(() => {});
});
document.getElementById('create-token-btn').addEventListener('click', createToken);
document.getElementById('account-done-btn').addEventListener('click', closeAccountModal);

// Manage journals modal
document.getElementById('manage-journals-modal').addEventListener('click', function(e) { if (e.target === this) closeManageJournalsModal(); });
document.getElementById('new-journal-name').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') submitNewJournal();
  if (e.key === 'Escape') closeManageJournalsModal();
});
document.getElementById('add-journal-btn').addEventListener('click', submitNewJournal);
document.getElementById('manage-journals-done-btn').addEventListener('click', closeManageJournalsModal);

// Journal list — event delegation for dynamically rendered delete buttons
document.getElementById('journal-list').addEventListener('click', function(e) {
  const btn = e.target.closest('.journal-delete-btn');
  if (btn) deleteJournal(Number(btn.dataset.journalId));
});

// Delete note button in titlebar
document.getElementById('delete-note-btn').addEventListener('click', function() {
  if (currentNote) deleteNote(currentNote.id, currentNote.title);
});

// Tree — event delegation for dynamically rendered folder/note items
document.getElementById('tree').addEventListener('click', function(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  if (el.dataset.action === 'open-note') openNote(Number(el.dataset.noteId));
  if (el.dataset.action === 'select-folder') selectFolder(Number(el.dataset.folderId));
});

// Folder view — event delegation for note cards
document.getElementById('folder-view-grid').addEventListener('click', function(e) {
  const el = e.target.closest('[data-action="open-note"]');
  if (!el) return;
  openNote(Number(el.dataset.noteId));
});

// Right-click context menu on note items in the tree
let ctxNoteId = null, ctxNoteTitle = null;

function hideNoteCtxMenu() {
  document.getElementById('note-ctx-menu').style.display = 'none';
}

document.getElementById('tree').addEventListener('contextmenu', function(e) {
  const el = e.target.closest('[data-action="open-note"]');
  if (!el) return;
  e.preventDefault();
  ctxNoteId = Number(el.dataset.noteId);
  ctxNoteTitle = el.title;
  const menu = document.getElementById('note-ctx-menu');
  menu.style.display = 'block';
  // Keep menu inside viewport
  const mw = 140, mh = 80;
  menu.style.left = Math.min(e.clientX, window.innerWidth - mw) + 'px';
  menu.style.top = Math.min(e.clientY, window.innerHeight - mh) + 'px';
});

// ── Zip download (ticket 607) ────────────────────────────────────────────
//
// Triggering the download with a navigation (hidden <a download> click)
// keeps the session cookie in play and lets the browser handle the file.
// But a blind navigation to a 404 replaces the page with a JSON body, so
// we preflight with HEAD first. The HEAD is cheap (no body transfer) and
// the Content-Disposition header tells us the filename to save as.
//
// We also check the rendered tree before the network round-trip, because
// the tree can be stale from another session and a tree-miss is the common
// case — no point hitting the network for a row we know isn't ours.
async function downloadZip(kind, id, title) {
  if (!rowExistsInTree(kind, id, folders, rootNotes, notesByFolder)) {
    showNotification('That row no longer exists — refresh and try again', true);
    return;
  }
  const url = buildZipUrl(kind, id);
  const fallbackName = buildZipFilename(kind, title);
  try {
    const head = await fetch(url, { method: 'HEAD' });
    if (!head.ok) {
      const msg = head.status === 404
        ? 'That row no longer exists — refresh and try again'
        : `Download failed (status ${head.status})`;
      showNotification(msg, true);
      return;
    }
    const filename = parseContentDispositionFilename(
      head.headers.get('content-disposition'),
      fallbackName
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    // Clean up after the navigation has been queued.
    setTimeout(() => a.remove(), 0);
  } catch (err) {
    showNotification(err.message || 'Download failed', true);
  }
}

document.getElementById('note-ctx-menu').addEventListener('click', async function(e) {
  const btn = e.target.closest('[data-ctx-action]');
  if (!btn) return;
  hideNoteCtxMenu();
  if (btn.dataset.ctxAction === 'open') openNote(ctxNoteId);
  if (btn.dataset.ctxAction === 'download') {
    await downloadZip('note', ctxNoteId, ctxNoteTitle);
  }
  if (btn.dataset.ctxAction === 'rename') {
    const newTitle = prompt(`Rename note "${ctxNoteTitle}":`, ctxNoteTitle);
    if (!newTitle || newTitle.trim() === ctxNoteTitle) return;
    try {
      await api('PATCH', `/api/v1/notes/${ctxNoteId}`, { title: newTitle.trim() });
      if (currentNote && currentNote.id === ctxNoteId) {
        currentNote.title = newTitle.trim();
        document.getElementById('note-title').value = newTitle.trim();
        document.title = newTitle.trim() + ' \u2014 thornotes';
      }
      await loadFolderTree();
    } catch (err) {
      showNotification(err.message || 'Failed to rename note', true);
    }
  }
  if (btn.dataset.ctxAction === 'delete') deleteNote(ctxNoteId, ctxNoteTitle);
});

document.addEventListener('click', hideNoteCtxMenu);

// Returns true when the focused element is a text input, select, or contenteditable
// (i.e. the CM6 editor, the title field, the tags field, or any modal input).
function isTextInputFocused() {
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape') { hideNoteCtxMenu(); hideFolderCtxMenu(); hideEditorCtxMenu(); hideTablePasteBar(); hideTablePicker(); return; }
  // Delete key: delete the currently open note, but never while typing.
  if (e.key === 'Delete' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    if (isTextInputFocused()) return;
    if (currentNote) {
      e.preventDefault();
      deleteNote(currentNote.id, currentNote.title);
    }
  }
});

// Right-click context menu on folder labels in the tree
let ctxFolderId = null, ctxFolderName = null;

function hideFolderCtxMenu() {
  document.getElementById('folder-ctx-menu').style.display = 'none';
}

document.getElementById('tree').addEventListener('contextmenu', function(e) {
  const el = e.target.closest('[data-action="select-folder"]');
  if (!el) return;
  e.preventDefault();
  ctxFolderId = Number(el.dataset.folderId);
  ctxFolderName = el.title || el.textContent.trim();
  const menu = document.getElementById('folder-ctx-menu');
  menu.style.display = 'block';
  const mw = 140, mh = 80;
  menu.style.left = Math.min(e.clientX, window.innerWidth - mw) + 'px';
  menu.style.top = Math.min(e.clientY, window.innerHeight - mh) + 'px';
});

document.getElementById('folder-ctx-menu').addEventListener('click', async function(e) {
  const btn = e.target.closest('[data-folder-ctx-action]');
  if (!btn) return;
  hideFolderCtxMenu();
  if (btn.dataset.folderCtxAction === 'download') {
    await downloadZip('folder', ctxFolderId, ctxFolderName);
  }
  if (btn.dataset.folderCtxAction === 'rename') {
    const newName = prompt(`Rename folder "${ctxFolderName}":`, ctxFolderName);
    if (!newName || newName.trim() === ctxFolderName) return;
    try {
      await api('PATCH', `/api/v1/folders/${ctxFolderId}`, { name: newName.trim() });
      await loadFolderTree();
    } catch (err) {
      showNotification(err.message || 'Failed to rename folder', true);
    }
  }
  if (btn.dataset.folderCtxAction === 'delete') {
    if (!confirm(`Delete folder "${ctxFolderName}" and all its contents?\n\nThis cannot be undone.`)) return;
    try {
      await api('DELETE', `/api/v1/folders/${ctxFolderId}`);
      if (currentFolderId === ctxFolderId) {
        currentFolderId = null;
        closeFolderView();
      }
      await loadFolderTree();
    } catch (err) {
      showNotification(err.message || 'Failed to delete folder', true);
    }
  }
});

document.addEventListener('click', hideFolderCtxMenu);

// Token list — event delegation for dynamically rendered buttons
document.getElementById('token-list').addEventListener('click', function(e) {
  const revokeBtn = e.target.closest('[data-action="revoke-token"]');
  if (revokeBtn) { revokeToken(Number(revokeBtn.dataset.tokenId)); return; }
  const permsBtn = e.target.closest('[data-action="edit-token-perms"]');
  if (permsBtn) openTokenPermsModal(Number(permsBtn.dataset.tokenId));
});

// Token permissions modal wiring.
document.getElementById('token-perms-modal').addEventListener('click', function(e) { if (e.target === this) closeTokenPermsModal(); });
document.getElementById('token-perms-cancel-btn').addEventListener('click', closeTokenPermsModal);
document.getElementById('token-perms-save-btn').addEventListener('click', saveTokenPerms);

// History modal
document.getElementById('history-btn').addEventListener('click', openHistoryModal);
document.getElementById('history-modal').addEventListener('click', function(e) { if (e.target === this) closeHistoryModal(); });
document.getElementById('history-cancel-btn').addEventListener('click', closeHistoryModal);
document.getElementById('history-restore-btn').addEventListener('click', restoreHistoryVersion);
document.getElementById('history-list').addEventListener('click', function(e) {
  const entry = e.target.closest('.history-entry');
  if (entry) selectHistoryEntry(entry.dataset.sha);
});

// Import modal
document.getElementById('import-btn').addEventListener('click', function() {
  document.getElementById('import-file-input').value = '';
  document.getElementById('import-status').textContent = '';
  document.getElementById('import-modal').style.display = 'flex';
});

document.getElementById('import-modal').addEventListener('click', function(e) { if (e.target === this) closeImportModal(); });
document.getElementById('import-cancel-btn').addEventListener('click', closeImportModal);

function closeImportModal() {
  document.getElementById('import-modal').style.display = 'none';
}

document.getElementById('import-confirm-btn').addEventListener('click', async function() {
  const fileInput = document.getElementById('import-file-input');
  const statusEl = document.getElementById('import-status');
  if (!fileInput.files || fileInput.files.length === 0) {
    statusEl.style.color = '#c00';
    statusEl.textContent = 'Please select a file.';
    return;
  }
  const file = fileInput.files[0];
  const formData = new FormData();
  formData.append('file', file);
  statusEl.style.color = 'var(--text-muted)';
  statusEl.textContent = 'Importing…';
  this.disabled = true;
  try {
    // Through api(), not a raw fetch: this is a mutating request and must get
    // the same stale-token refetch-and-replay as every other write. A multi-file
    // import that 403s because another tab rotated the token is the same
    // edit-loss bug with more at stake. api() passes the FormData through
    // untouched (no Content-Type of its own) so the browser still sets the
    // multipart boundary, and attaches X-CSRF-Token itself.
    const body = await api('POST', '/api/v1/import', formData);
    statusEl.style.color = '#2e7d32';
    statusEl.textContent = `Imported ${body.notes_created} note${body.notes_created !== 1 ? 's' : ''}` +
      (body.folders_created ? ` and ${body.folders_created} folder${body.folders_created !== 1 ? 's' : ''}` : '') + '.';
    await loadFolderTree();
  } catch (err) {
    statusEl.style.color = '#c00';
    statusEl.textContent = err.message || 'Import failed.';
  } finally {
    this.disabled = false;
  }
});

// Disk full banner
document.getElementById('disk-full-dismiss').addEventListener('click', function() { document.getElementById('disk-full-banner').style.display = 'none'; });
// The session-expired banner has no dismiss — the only recovery is a reload,
// which re-runs auth and drops the user on the login screen.
document.getElementById('session-expired-reload').addEventListener('click', function() { location.reload(); });

// ── Table feature ──────────────────────────────────────────────────────────

// Hide the paste conversion bar and clear pending state.
function hideTablePasteBar() {
  _pendingTablePaste = null;
  const bar = document.getElementById('table-paste-bar');
  if (bar) bar.style.display = 'none';
}

// ── Table size picker ─────────────────────────────────────────────────────────

const TSP_COLS = 8;
const TSP_ROWS = 8;

(function initTablePicker() {
  const grid = document.getElementById('tsp-grid');
  if (!grid) return;
  for (let r = 1; r <= TSP_ROWS; r++) {
    for (let c = 1; c <= TSP_COLS; c++) {
      const cell = document.createElement('div');
      cell.className = 'tsp-cell';
      cell.dataset.row = r;
      cell.dataset.col = c;
      grid.appendChild(cell);
    }
  }
})();

function hideTablePicker() {
  const picker = document.getElementById('table-size-picker');
  if (picker) picker.style.display = 'none';
}

function showTablePicker(anchorBtn) {
  const picker = document.getElementById('table-size-picker');
  if (!picker) return;
  // Reset highlight to 1×1
  updateTablePickerHighlight(1, 1);
  // Position below the anchor button
  const rect = anchorBtn.getBoundingClientRect();
  picker.style.display = 'block';
  const pw = picker.offsetWidth;
  const ph = picker.offsetHeight;
  let left = rect.left;
  let top = rect.bottom + 4;
  if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
  if (top + ph > window.innerHeight - 8) top = rect.top - ph - 4;
  picker.style.left = left + 'px';
  picker.style.top = top + 'px';
}

function updateTablePickerHighlight(rows, cols) {
  const grid = document.getElementById('tsp-grid');
  const label = document.getElementById('tsp-label');
  if (!grid) return;
  grid.querySelectorAll('.tsp-cell').forEach(function(cell) {
    const r = +cell.dataset.row;
    const c = +cell.dataset.col;
    cell.classList.toggle('active', r <= rows && c <= cols);
  });
  if (label) label.textContent = cols + ' \u00d7 ' + rows;
}

function insertTableTemplate(rows, cols) {
  if (!editor) return;
  hideTablePicker();
  const view = editor._view;
  const sel = view.state.selection.main;
  const lineStart = view.state.doc.lineAt(sel.from).from;
  const prefix = sel.from === lineStart ? '' : '\n';
  const header = '| ' + Array.from({ length: cols }, function(_, i) { return 'Col ' + (i + 1); }).join(' | ') + ' |';
  const sep    = '| ' + Array.from({ length: cols }, function() { return '--------'; }).join(' | ') + ' |';
  const row    = '| ' + Array.from({ length: cols }, function() { return 'Cell    '; }).join(' | ') + ' |';
  const lines  = [header, sep].concat(Array.from({ length: rows }, function() { return row; }));
  const tpl = prefix + lines.join('\n') + '\n';
  const cursorAt = sel.from + prefix.length + 2;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: tpl },
    selection: { anchor: cursorAt, head: cursorAt + ('Col 1').length },
  });
  view.focus();
}

document.getElementById('tsp-grid').addEventListener('mouseover', function(e) {
  const cell = e.target.closest('.tsp-cell');
  if (!cell) return;
  updateTablePickerHighlight(+cell.dataset.row, +cell.dataset.col);
});

document.getElementById('tsp-grid').addEventListener('click', function(e) {
  const cell = e.target.closest('.tsp-cell');
  if (!cell) return;
  insertTableTemplate(+cell.dataset.row, +cell.dataset.col);
});

function handleTableBtn(e, btn) {
  e.stopPropagation();
  // If there is a tabular selection, convert it immediately.
  if (editor) {
    const view = editor._view;
    const sel = view.state.selection.main;
    if (!sel.empty) {
      const text = view.state.doc.sliceString(sel.from, sel.to);
      if (parseTabularText(text)) {
        selectionToTable();
        return;
      }
    }
  }
  const picker = document.getElementById('table-size-picker');
  if (picker && picker.style.display !== 'none') {
    hideTablePicker();
  } else {
    showTablePicker(btn);
  }
}

// Replace the just-pasted raw text with its Markdown table equivalent.
function convertPasteToTable() {
  if (!_pendingTablePaste || !editor) return;
  const { from, text, rows } = _pendingTablePaste;
  // Clear state BEFORE dispatching so onEditorChange doesn't re-hide the bar.
  _pendingTablePaste = null;
  hideTablePasteBar();
  const table = rowsToMarkdownTable(rows);
  editor._view.dispatch({
    changes: { from, to: from + text.length, insert: table },
  });
  editor._view.focus();
}

// Replace the current editor selection with a Markdown table.
// Called from the editor context menu and (when selection is tabular) the toolbar.
function selectionToTable() {
  if (!editor) return;
  const view = editor._view;
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const text = view.state.doc.sliceString(sel.from, sel.to);
  const rows = parseTabularText(text);
  if (!rows) {
    showNotification('Selection is not CSV/TSV — nothing to convert', true);
    return;
  }
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: rowsToMarkdownTable(rows) },
  });
  view.focus();
}

// Hide the editor context menu.
function hideEditorCtxMenu() {
  const m = document.getElementById('editor-ctx-menu');
  if (m) m.style.display = 'none';
}

// Editor context menu click handler.
document.getElementById('editor-ctx-menu').addEventListener('click', function(e) {
  const btn = e.target.closest('[data-editor-ctx-action]');
  if (!btn) return;
  hideEditorCtxMenu();
  const action = btn.dataset.editorCtxAction;
  if (action === 'to-table') { selectionToTable(); return; }
  if (action === 'formatTable') { formatTableAtCursor(); return; }
  if (CM6.commands[action]) { CM6.commands[action](editor); return; }
});

document.addEventListener('click', hideEditorCtxMenu);
document.addEventListener('click', function(e) {
  if (!e.target.closest('#table-size-picker') && !e.target.closest('#cm6-table-btn')) {
    hideTablePicker();
  }
});

// ── CM6 extra commands ─────────────────────────────────────────────────────
// Extend the vendor bundle's command map with commands that require app context.
CM6.commands.table = function(ed) {
  const view = ed._view;
  const { state } = view;
  const sel = state.selection.main;

  // If there's a selection and it looks tabular, convert it.
  if (!sel.empty) {
    const text = state.doc.sliceString(sel.from, sel.to);
    const rows = parseTabularText(text);
    if (rows) {
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: rowsToMarkdownTable(rows) },
      });
      view.focus();
      return;
    }
  }

  // No selection (or non-tabular selection): insert a blank template.
  const lineStart = state.doc.lineAt(sel.from).from;
  const prefix = sel.from === lineStart ? '' : '\n';
  const tpl = prefix + '| Header 1 | Header 2 | Header 3 |\n| -------- | -------- | -------- |\n| Cell     | Cell     | Cell     |\n';
  const cursorAt = sel.from + prefix.length + 2;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: tpl },
    selection: { anchor: cursorAt, head: cursorAt + 8 }, // pre-select "Header 1"
  });
  view.focus();
};

// ── Board view (kanban boards from /api/v1/kanban) ───────────────────────────
//
// Boards are markdown files under the reserved _kanban directory (schema
// kanban/v1). The board view renders one board at a time from
// GET /api/v1/kanban/boards/:id and writes changes back through the same API:
// add a ticket in a column, move a ticket by drag-and-drop or the per-card
// column select. Every write rewrites the .md file and the server notifies
// kanban_changed over SSE, so other tabs refresh without a reload.

let boardViewLoaded = false;
let _boardCurrentRaw = null;   // last board JSON from the server
let _boardCurrentView = null;  // buildBoardView() render model
let _boardCurrentId = null;    // board id on screen
let _boardSummaries = [];      // GET /api/v1/kanban/boards

function relativeDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const now = Date.now();
  const diffMs = now - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin + 'm ago';
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return diffHr + 'h ago';
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return diffDay + 'd ago';
  const diffMon = Math.floor(diffDay / 30);
  if (diffMon < 12) return diffMon + 'mo ago';
  const diffYr = Math.floor(diffDay / 365);
  return diffYr + 'y ago';
}

function renderBoardPicker() {
  const picker = document.getElementById('board-picker');
  if (!picker) return;
  picker.innerHTML = '';
  if (_boardSummaries.length < 2) {
    picker.hidden = true;
    return;
  }
  picker.hidden = false;
  for (const b of _boardSummaries) {
    const opt = document.createElement('option');
    opt.value = b.id;
    opt.textContent = b.title + ' (' + b.cards + ')';
    if (b.id === _boardCurrentId) opt.selected = true;
    picker.appendChild(opt);
  }
}

async function loadBoardView() {
  const body = document.getElementById('board-body');
  const loading = document.getElementById('board-loading');
  const summary = document.getElementById('board-summary');
  const titleEl = document.getElementById('board-title');

  if (loading) loading.style.display = '';
  if (summary) summary.textContent = '';

  try {
    const boards = await api('GET', '/api/v1/kanban/boards');
    if (!boardViewActive) return; // toggled off while loading
    _boardSummaries = Array.isArray(boards) ? boards : [];

    if (_boardSummaries.length === 0) {
      _boardCurrentId = null;
      _boardCurrentRaw = null;
      _boardCurrentView = null;
      if (titleEl) titleEl.textContent = 'Boards';
      renderBoardPicker();
      renderBoardEmpty(body);
      boardViewLoaded = true;
      return;
    }

    let wanted = _boardCurrentId;
    try {
      const saved = localStorage.getItem('boardViewCurrentId');
      if (saved) wanted = wanted || saved;
    } catch (e) {}
    if (!_boardSummaries.some(b => b.id === wanted)) wanted = _boardSummaries[0].id;

    await loadBoard(wanted);
    boardViewLoaded = true;
  } catch (err) {
    if (body) {
      body.innerHTML = '';
      const errEl = document.createElement('div');
      errEl.className = 'bv-error';
      errEl.textContent = 'Failed to load boards.';
      body.appendChild(errEl);
    }
  }
}

async function loadBoard(id) {
  const body = document.getElementById('board-body');
  if (!body || !id) return;
  try {
    const board = await api('GET', `/api/v1/kanban/boards/${encodeURIComponent(id)}`);
    if (!boardViewActive) return;
    _boardCurrentId = id;
    try { localStorage.setItem('boardViewCurrentId', id); } catch (e) {}
    const titleEl = document.getElementById('board-title');
    if (titleEl) titleEl.textContent = board.title || 'Board';
    renderBoardPicker();
    renderBoard(board, body);
  } catch (err) {
    body.innerHTML = '';
    const errEl = document.createElement('div');
    errEl.className = 'bv-error';
    errEl.textContent = 'Failed to load board.';
    body.appendChild(errEl);
  }
}

function renderBoardEmpty(container) {
  if (!container) return;
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'bv-empty';

  const msg = document.createElement('p');
  msg.textContent = 'No kanban boards yet. Boards live as markdown files under _kanban/.';
  wrap.appendChild(msg);

  const form = document.createElement('form');
  form.className = 'bv-new-board-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'bv-new-board-title';
  input.placeholder = 'Board title, e.g. Dev Team';
  input.setAttribute('aria-label', 'New board title');
  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.className = 'bv-new-board-btn';
  btn.textContent = 'Create board';
  form.appendChild(input);
  form.appendChild(btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) { showNotification('Board title is required', true); return; }
    try {
      const board = await api('POST', '/api/v1/kanban/boards', { title });
      _boardCurrentId = board.id;
      await loadBoardView();
      showNotification('Board created');
    } catch (err) {
      showNotification('Failed to create board: ' + (err.message || err), true);
    }
  });
  wrap.appendChild(form);
  container.appendChild(wrap);
}

function renderBoard(rawBoard, container) {
  if (!container) return;
  container.innerHTML = '';
  _boardCurrentRaw = rawBoard;
  const view = buildBoardView(rawBoard);
  _boardCurrentView = view;

  const summary = document.getElementById('board-summary');
  if (summary) {
    summary.textContent = view.totalCards + ' ticket' + (view.totalCards !== 1 ? 's' : '') +
      ' across ' + view.lanes.length + ' lane' + (view.lanes.length !== 1 ? 's' : '');
  }
  if (view.stray > 0) {
    showNotification(view.stray + ' card(s) sit in an undeclared column and are hidden', true);
  }

  // Read persisted open-lane state. First visit = all collapsed. A board with
  // no cards shows one open "No lane" lane so the first ticket can be added.
  let openLanes;
  try { openLanes = loadOpenLanes(localStorage); } catch (e) { openLanes = []; }
  const openSet = new Set(openLanes);
  const lanes = view.lanes.length ? view.lanes : [{ key: NO_LANE_KEY, label: NO_LANE_LABEL }];
  const columnOrder = view.columns.map(c => c.name);

  const fragment = document.createDocumentFragment();

  for (const lane of lanes) {
    const laneEl = document.createElement('div');
    laneEl.className = 'bv-lane';
    laneEl.dataset.lane = lane.key;

    const isOpen = view.totalCards === 0 || openSet.has(lane.key);
    const cardCount = countLaneCards(view, lane.key);
    const breakdown = laneStatusBreakdown(view, lane.key);
    const headerText = formatLaneHeaderLabel(lane.label, cardCount, breakdown, columnOrder);

    const columnsId = 'bv-columns-' + lane.key.replace(/[^a-zA-Z0-9_-]/g, '_');

    const laneHeaderBtn = document.createElement('button');
    laneHeaderBtn.type = 'button';
    laneHeaderBtn.className = 'bv-lane-header';
    laneHeaderBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    laneHeaderBtn.setAttribute('aria-controls', columnsId);
    laneHeaderBtn.textContent = headerText;
    laneHeaderBtn.dataset.laneKey = lane.key;
    laneEl.appendChild(laneHeaderBtn);

    const columnsEl = document.createElement('div');
    columnsEl.className = 'bv-columns';
    columnsEl.id = columnsId;
    if (!isOpen) columnsEl.hidden = true;

    if (isOpen) {
      for (const col of view.columns) {
        const laneCards = laneColumnCards(view, lane.key, col.name);
        const colEl = document.createElement('div');
        colEl.className = 'bv-column';
        colEl.dataset.column = col.name;
        colEl.dataset.lane = lane.key;

        const colHeader = document.createElement('div');
        colHeader.className = 'bv-column-header';
        const colTitle = document.createElement('span');
        colTitle.className = 'bv-column-label';
        colTitle.textContent = col.label;
        const colCount = document.createElement('span');
        colCount.className = 'bv-column-count';
        colCount.textContent = String(laneCards.length);
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'bv-add-btn';
        addBtn.textContent = '+';
        addBtn.title = 'Add ticket to ' + col.label;
        addBtn.setAttribute('aria-label', 'Add ticket to ' + col.label + ' in ' + lane.label);
        addBtn.dataset.column = col.name;
        colHeader.appendChild(colTitle);
        colHeader.appendChild(colCount);
        colHeader.appendChild(addBtn);
        colEl.appendChild(colHeader);

        const cardsEl = document.createElement('div');
        cardsEl.className = 'bv-column-cards';

        for (const card of laneCards) {
          cardsEl.appendChild(renderCard(card, col.name, col.label, columnOrder));
        }
        colEl.appendChild(cardsEl);

        // Inline add-ticket form, hidden until the + button is pressed.
        const form = document.createElement('form');
        form.className = 'bv-add-form';
        form.hidden = true;
        form.dataset.column = col.name;

        const titleInput = document.createElement('input');
        titleInput.type = 'text';
        titleInput.className = 'bv-add-title';
        titleInput.placeholder = 'Ticket title';
        titleInput.setAttribute('aria-label', 'Ticket title in ' + col.label);
        const laneInput = document.createElement('input');
        laneInput.type = 'text';
        laneInput.className = 'bv-add-lane';
        laneInput.placeholder = 'Lane';
        // Pre-fill the raw lane value, not the title-cased display label:
        // lane is free text, so "bugfix" and "Bugfix" are two different lanes.
        laneInput.value = lane.key === NO_LANE_KEY ? '' : lane.key;
        laneInput.setAttribute('aria-label', 'Lane');
        const priInput = document.createElement('input');
        priInput.type = 'text';
        priInput.inputMode = 'numeric';
        priInput.className = 'bv-add-priority';
        priInput.placeholder = 'P';
        priInput.setAttribute('aria-label', 'Priority (optional)');
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'bv-add-submit';
        submit.textContent = 'Add';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'bv-add-cancel';
        cancel.textContent = 'Cancel';
        form.appendChild(titleInput);
        form.appendChild(laneInput);
        form.appendChild(priInput);
        form.appendChild(submit);
        form.appendChild(cancel);
        colEl.appendChild(form);

        columnsEl.appendChild(colEl);
      }
    }

    laneEl.appendChild(columnsEl);
    fragment.appendChild(laneEl);
  }

  container.appendChild(fragment);
}

function renderCard(card, columnName, columnLabel, columnOrder) {
  const el = document.createElement('div');
  el.className = 'bv-card';
  el.dataset.cardId = card.id;
  el.dataset.column = columnName;
  el.draggable = true;
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', card.title + ' — ' + columnLabel);

  const titleEl = document.createElement('div');
  titleEl.className = 'bv-card-title';
  titleEl.textContent = card.title;
  el.appendChild(titleEl);

  const metaEl = document.createElement('div');
  metaEl.className = 'bv-card-meta';
  if (card.priority != null) {
    const priEl = document.createElement('span');
    priEl.className = 'bv-card-priority';
    priEl.textContent = 'P' + card.priority;
    metaEl.appendChild(priEl);
  }
  if (card.owner) {
    const ownerEl = document.createElement('span');
    ownerEl.className = 'bv-card-owner';
    ownerEl.textContent = card.owner;
    metaEl.appendChild(ownerEl);
  }
  const dateEl = document.createElement('span');
  dateEl.className = 'bv-card-date';
  dateEl.textContent = relativeDate(card.updated);
  metaEl.appendChild(dateEl);
  el.appendChild(metaEl);

  if (card.tags && card.tags.length > 0) {
    const tagsEl = document.createElement('div');
    tagsEl.className = 'bv-card-tags';
    for (const tag of card.tags) {
      const tagEl = document.createElement('span');
      tagEl.className = 'bv-card-tag';
      tagEl.textContent = tag;
      tagsEl.appendChild(tagEl);
    }
    el.appendChild(tagsEl);
  }

  // Keyboard / no-drag way to move a ticket: a column select on the card.
  const select = document.createElement('select');
  select.className = 'bv-move-select';
  select.setAttribute('aria-label', 'Move "' + card.title + '" to column');
  for (const name of columnOrder) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = humaniseColumn(name);
    if (name === columnName) opt.selected = true;
    select.appendChild(opt);
  }
  el.appendChild(select);

  return el;
}

// Toggle a lane's collapsed/expanded state and re-render the board in place.
function toggleBoardLane(laneKey) {
  if (!_boardCurrentRaw) return;
  const body = document.getElementById('board-body');
  if (!body) return;
  let openLanes;
  try { openLanes = loadOpenLanes(localStorage); } catch (e) { openLanes = []; }
  const next = toggleLane(openLanes, laneKey);
  try { saveOpenLanes(localStorage, next); } catch (e) {}
  renderBoard(_boardCurrentRaw, body);
}

async function boardAddCard(column, form) {
  if (!_boardCurrentId) return;
  const titleInput = form.querySelector('.bv-add-title');
  const laneInput = form.querySelector('.bv-add-lane');
  const priInput = form.querySelector('.bv-add-priority');
  const built = buildAddCardBody({
    title: titleInput ? titleInput.value : '',
    column,
    lane: laneInput ? laneInput.value : '',
    priority: priInput ? priInput.value : '',
  });
  if (built.error) { showNotification(built.error, true); return; }
  try {
    await api('POST', `/api/v1/kanban/boards/${encodeURIComponent(_boardCurrentId)}/cards`, built.body);
    // Open the lane the ticket landed in, so a board with collapsed lanes
    // actually shows the card that was just added.
    try {
      const laneKey = built.body.lane ? built.body.lane : NO_LANE_KEY;
      const open = loadOpenLanes(localStorage);
      if (open.indexOf(laneKey) === -1) saveOpenLanes(localStorage, open.concat([laneKey]));
    } catch (e) {}
    await loadBoard(_boardCurrentId);
    showNotification('Ticket added');
  } catch (err) {
    showNotification('Failed to add ticket: ' + (err.message || err), true);
  }
}

async function boardMoveCard(cardId, column) {
  if (!_boardCurrentId || !cardId || !column) return;
  try {
    await api('PATCH', `/api/v1/kanban/boards/${encodeURIComponent(_boardCurrentId)}/cards/${encodeURIComponent(cardId)}`, { column });
    await loadBoard(_boardCurrentId);
  } catch (err) {
    showNotification('Failed to move ticket: ' + (err.message || err), true);
    // Reload so the board shows the server's state rather than the dropped change.
    await loadBoard(_boardCurrentId);
  }
}

function toggleBoardView() {
  if (boardViewActive) {
    // Closing the board restores the single pane that was underneath it — the
    // open note, else the folder view, else the empty state. It never shows
    // the empty state on top of a still-displayed note.
    if (paneBeforeBoard === 'note' && currentNote) {
      applyMainPane('note');
    } else if (paneBeforeBoard === 'folder' && currentFolderViewId) {
      applyMainPane('folder');
    } else {
      applyMainPane(resolveMainPane({ hasNote: !!currentNote }));
    }
    return;
  }
  paneBeforeBoard = activePane === 'board' ? 'empty' : activePane;
  applyMainPane('board');
  loadBoardView();
}

function initBoardView() {
  const btn = document.getElementById('board-toggle-btn');
  if (!btn) return;

  // Restore state from localStorage
  let saved = false;
  try { saved = localStorage.getItem('boardViewActive') === 'true'; } catch (e) {}
  if (saved) {
    // The DOM starts on the empty-state pane; open the board if that is where
    // the user left off.
    toggleBoardView();
  }

  btn.addEventListener('click', function(e) {
    e.preventDefault();
    toggleBoardView();
  });

  const picker = document.getElementById('board-picker');
  if (picker) {
    picker.addEventListener('change', function() {
      if (this.value) loadBoard(this.value);
    });
  }
}

// Board lane header click — toggle the lane's collapsed/expanded state.
// Delegated so it survives re-renders (renderBoard rebuilds the DOM).
document.addEventListener('click', function(e) {
  const btn = e.target.closest('button.bv-lane-header');
  if (!btn) return;
  e.preventDefault();
  const laneKey = btn.dataset.laneKey;
  if (laneKey) toggleBoardLane(laneKey);
});

// "+ Add ticket" button — reveal the inline add form in that column.
document.addEventListener('click', function(e) {
  const btn = e.target.closest('button.bv-add-btn');
  if (!btn) return;
  e.preventDefault();
  const col = btn.closest('.bv-column');
  if (!col) return;
  const form = col.querySelector('form.bv-add-form');
  if (!form) return;
  form.hidden = false;
  const input = form.querySelector('.bv-add-title');
  if (input) input.focus();
});

// Cancel closes the inline add form.
document.addEventListener('click', function(e) {
  const btn = e.target.closest('button.bv-add-cancel');
  if (!btn) return;
  e.preventDefault();
  const form = btn.closest('form.bv-add-form');
  if (form) form.hidden = true;
});

// Inline add form submit.
document.addEventListener('submit', function(e) {
  const form = e.target.closest('form.bv-add-form');
  if (!form) return;
  e.preventDefault();
  boardAddCard(form.dataset.column, form);
});

// Per-card column select — the keyboard/no-drag move path.
document.addEventListener('change', function(e) {
  const sel = e.target.closest('select.bv-move-select');
  if (!sel) return;
  const card = sel.closest('.bv-card');
  if (!card) return;
  boardMoveCard(card.dataset.cardId, sel.value);
});

// Drag-and-drop: a card dragged onto another column moves it there.
document.addEventListener('dragstart', function(e) {
  const card = e.target.closest && e.target.closest('.bv-card');
  if (!card) return;
  card.classList.add('bv-card-dragging');
  if (e.dataTransfer) {
    e.dataTransfer.setData('text/plain', card.dataset.cardId || '');
    e.dataTransfer.effectAllowed = 'move';
  }
});

document.addEventListener('dragend', function(e) {
  const card = e.target.closest && e.target.closest('.bv-card');
  if (card) card.classList.remove('bv-card-dragging');
  document.querySelectorAll('.bv-column.bv-drop-target').forEach(el => el.classList.remove('bv-drop-target'));
});

document.addEventListener('dragover', function(e) {
  const col = e.target.closest && e.target.closest('.bv-column');
  if (!col) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  col.classList.add('bv-drop-target');
});

document.addEventListener('dragleave', function(e) {
  const col = e.target.closest && e.target.closest('.bv-column');
  if (!col) return;
  if (e.relatedTarget && col.contains(e.relatedTarget)) return;
  col.classList.remove('bv-drop-target');
});

document.addEventListener('drop', function(e) {
  const col = e.target.closest && e.target.closest('.bv-column');
  if (!col) return;
  e.preventDefault();
  col.classList.remove('bv-drop-target');
  const cardId = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
  const column = col.dataset.column;
  if (!cardId || !column) return;
  // A drop back on the card's own column is a no-op, not a write.
  const cardEl = document.querySelector('.bv-card[data-card-id="' + cardId + '"]');
  if (cardEl && cardEl.dataset.column === column) return;
  boardMoveCard(cardId, column);
});

// Initialise board view toggle on load
initBoardView();

// Settings modal
document.getElementById('settings-modal').addEventListener('click', function(e) { if (e.target === this) closeSettings(); });
document.getElementById('settings-done-btn').addEventListener('click', closeSettings);
document.getElementById('theme-select').addEventListener('change', function() { applyTheme(this.value); });
document.getElementById('auto-collapse-toggle').addEventListener('change', function() {
  localStorage.setItem('autoCollapse', this.checked ? 'true' : 'false');
  if (this.checked) _resetAutoCollapseTimer();
  else if (_autoCollapseTimer) { clearTimeout(_autoCollapseTimer); _autoCollapseTimer = null; }
});
document.getElementById('default-note-view-select').addEventListener('change', function() {
  // Applying it now means the dropdown and the titlebar switcher never disagree.
  setNoteView(this.value);
});
document.getElementById('auto-lint-toggle').addEventListener('change', function() {
  localStorage.setItem('autoLint', this.checked ? 'true' : 'false');
  applyLintSetting();
});

// Browser back/forward — reopen the note recorded in history state.
window.addEventListener('popstate', function(e) {
  if (e.state && e.state.noteId) {
    openNote(e.state.noteId, { historyMode: 'none' });
  }
});
