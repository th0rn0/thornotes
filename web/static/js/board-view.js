/* thornotes — board view utilities
   Pure functions; no DOM dependencies so they run under Node for testing.

   A board comes from GET /api/v1/kanban/boards/:id and has the kanban/v1 shape:
     { id, title, columns: [name...],
       cards: [{id, column, title, lane, priority, owner, tags, updated}] }

   The board file on disk (_kanban/<board-id>.md) is the source of truth. These
   functions only shape the server's JSON for rendering: columns in declaration
   order, swimlanes from the cards' `lane` field (sorted, "No lane" last). */
'use strict';

const DEFAULT_COLUMNS = ['todo', 'ready', 'running', 'in-review', 'blocked', 'done', 'archived'];

const NO_LANE_KEY = '__no_lane__';
const NO_LANE_LABEL = 'No lane';

/**
 * Humanise a column name: 'in-review' → 'In review', 'todo' → 'Todo'.
 * First letter capitalised, hyphens replaced with spaces.
 */
function humaniseColumn(name) {
  const spaced = String(name == null ? '' : name).replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Title-case a lane label; empty becomes the shared "No lane" label. */
function laneLabel(lane) {
  if (!lane) return NO_LANE_LABEL;
  return lane.charAt(0).toUpperCase() + lane.slice(1);
}

/** The lane key a card belongs to (its `lane`, or the "No lane" bucket). */
function laneKeyOf(card) {
  if (!card) return NO_LANE_KEY;
  return card.lane ? card.lane : NO_LANE_KEY;
}

/**
 * buildBoardView: turn the server's board JSON into the render model.
 *
 *  - columns: declared columns, in declaration order, each with its cards in
 *    row order. A card whose column is not declared is counted in `stray` and
 *    not rendered (the server rejects such a file, so this is defence only).
 *  - lanes: distinct card lanes, sorted; the "No lane" bucket (__no_lane__) is
 *    appended last when at least one placed card has no lane.
 *  - totalCards: number of placed cards.
 */
function buildBoardView(board) {
  const raw = board && typeof board === 'object' ? board : {};
  const columns = Array.isArray(raw.columns) ? raw.columns : [];
  const cards = Array.isArray(raw.cards) ? raw.cards : [];

  const byColumn = new Map(columns.map(c => [c, []]));
  const laneSet = new Set();
  let hasNoLane = false;
  let stray = 0;

  for (const card of cards) {
    if (!card || !byColumn.has(card.column)) { stray++; continue; }
    byColumn.get(card.column).push(card);
    if (card.lane) laneSet.add(card.lane);
    else hasNoLane = true;
  }

  const laneKeys = Array.from(laneSet).sort();
  if (hasNoLane) laneKeys.push(NO_LANE_KEY);

  let totalCards = 0;
  for (const list of byColumn.values()) totalCards += list.length;

  return {
    id: raw.id || '',
    title: raw.title || '',
    columns: columns.map(name => ({
      name,
      label: humaniseColumn(name),
      cards: byColumn.get(name),
    })),
    lanes: laneKeys.map(key => ({
      key,
      label: key === NO_LANE_KEY ? NO_LANE_LABEL : laneLabel(key),
    })),
    totalCards,
    stray,
  };
}

/** Cards of one lane inside one column, in row order. */
function laneColumnCards(view, laneKey, columnName) {
  if (!view || !Array.isArray(view.columns)) return [];
  const col = view.columns.find(c => c.name === columnName);
  if (!col) return [];
  return col.cards.filter(card => laneKeyOf(card) === laneKey);
}

/** Total cards in one lane across every column. */
function countLaneCards(view, laneKey) {
  if (!view || !Array.isArray(view.columns)) return 0;
  let total = 0;
  for (const col of view.columns) {
    for (const card of col.cards) {
      if (laneKeyOf(card) === laneKey) total++;
    }
  }
  return total;
}

/** Per-column card counts for one lane: { columnName: count }. */
function laneStatusBreakdown(view, laneKey) {
  const out = {};
  if (!view || !Array.isArray(view.columns)) return out;
  for (const col of view.columns) {
    const n = col.cards.filter(card => laneKeyOf(card) === laneKey).length;
    if (n > 0) out[col.name] = n;
  }
  return out;
}

/**
 * Format a lane header label: "Label · N" plus a per-column breakdown when
 * there is one, e.g. "Thornotes · 5  —  2 todo · 1 running".
 */
function formatLaneHeaderLabel(label, count, breakdown, columnOrder) {
  const base = label + ' · ' + count;
  if (!breakdown || typeof breakdown !== 'object') return base;
  const order = Array.isArray(columnOrder) ? columnOrder : [];
  const keys = Object.keys(breakdown).filter(k => breakdown[k] > 0);
  if (keys.length === 0) return base;
  const idx = new Map(order.map((s, i) => [s, i]));
  keys.sort((a, b) => {
    const ai = idx.has(a) ? idx.get(a) : Number.MAX_SAFE_INTEGER;
    const bi = idx.has(b) ? idx.get(b) : Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const parts = keys.map(k => breakdown[k] + ' ' + humaniseColumn(k).toLowerCase());
  return base + '  —  ' + parts.join(' · ');
}

/**
 * parsePriority: parse the priority input of the add form.
 * Returns { value } (integer or null for empty) or { error } for garbage.
 */
function parsePriority(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (s === '') return { value: null };
  if (!/^-?\d{1,4}$/.test(s)) return { error: 'Priority must be a whole number' };
  return { value: parseInt(s, 10) };
}

/** The POST body for a new card, or { error } when the title is missing. */
function buildAddCardBody(fields) {
  const f = fields || {};
  const title = String(f.title == null ? '' : f.title).trim();
  if (!title) return { error: 'Title is required' };
  const body = { title, column: f.column };
  const lane = String(f.lane == null ? '' : f.lane).trim();
  if (lane) body.lane = lane;
  const pri = parsePriority(f.priority);
  if (pri.error) return { error: pri.error };
  if (pri.value != null) body.priority = pri.value;
  const owner = String(f.owner == null ? '' : f.owner).trim();
  if (owner) body.owner = owner;
  return { body };
}

// ── Collapsible-lane state helpers ──────────────────────────────────────────
// Pure functions over the `boardOpenLanes` localStorage payload.
// The payload is a JSON array of lane keys (lane labels or '__no_lane__').
// Missing, corrupt, or non-array values are treated as [] (all collapsed).
// None of these functions throw on bad input.

const BOARD_OPEN_LANES_KEY = 'boardOpenLanes';

/** Read the list of open lane keys from a storage-like object. Never throws. */
function loadOpenLanes(storage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  let raw;
  try { raw = storage.getItem(BOARD_OPEN_LANES_KEY); } catch (e) { return []; }
  if (raw == null || raw === '') return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return []; }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  const out = [];
  for (const item of parsed) {
    if (typeof item !== 'string' || item === '') continue;
    if (!seen.has(item)) { seen.add(item); out.push(item); }
  }
  return out;
}

/** Write the list of open lane keys to storage. Never throws. */
function saveOpenLanes(storage, lanes) {
  if (!storage || typeof storage.setItem !== 'function') return;
  const arr = Array.isArray(lanes) ? lanes : [];
  const clean = [];
  const seen = new Set();
  for (const item of arr) {
    if (typeof item !== 'string' || item === '') continue;
    if (!seen.has(item)) { seen.add(item); clean.push(item); }
  }
  try { storage.setItem(BOARD_OPEN_LANES_KEY, JSON.stringify(clean)); } catch (e) {}
}

/** Toggle a lane key in an open-lanes list. Returns a NEW array (does not mutate). */
function toggleLane(lanes, key) {
  const arr = Array.isArray(lanes) ? lanes : [];
  if (typeof key !== 'string' || key === '') return arr.slice();
  const idx = arr.indexOf(key);
  if (idx === -1) return arr.concat([key]);
  const next = arr.slice();
  next.splice(idx, 1);
  return next;
}

// CommonJS export for the Node.js test runner — no-op in browsers.
if (typeof module !== 'undefined') {
  module.exports = {
    DEFAULT_COLUMNS,
    NO_LANE_KEY,
    NO_LANE_LABEL,
    humaniseColumn,
    laneLabel,
    laneKeyOf,
    buildBoardView,
    laneColumnCards,
    countLaneCards,
    laneStatusBreakdown,
    formatLaneHeaderLabel,
    parsePriority,
    buildAddCardBody,
    BOARD_OPEN_LANES_KEY,
    loadOpenLanes,
    saveOpenLanes,
    toggleLane,
  };
}
