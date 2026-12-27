/* thornotes — board-view test suite
   Unit tests for the pure kanban/v1 board utilities. */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('./board-view.js');

const board = () => ({
  id: 'dev-team',
  title: 'Dev Team',
  columns: ['todo', 'ready', 'running', 'in-review', 'blocked', 'done', 'archived'],
  cards: [
    { id: 'k_00000001', column: 'todo', title: 'Fix login', lane: 'Thornotes', priority: 50, owner: 'eng-manager', tags: ['bug'], updated: '2026-12-27T10:00:00Z' },
    { id: 'k_00000002', column: 'todo', title: 'Add tests', lane: 'Backitup', updated: '2026-12-26T10:00:00Z' },
    { id: 'k_00000003', column: 'done', title: 'Loose ticket' },
    { id: 'k_00000004', column: 'done', title: 'Another Thornotes', lane: 'Thornotes' },
  ],
});

// ── humaniseColumn / laneLabel / laneKeyOf ──────────────────────────────────

describe('humaniseColumn', () => {
  it('capitalises and replaces hyphens', () => {
    assert.equal(humaniseColumn('todo'), 'Todo');
    assert.equal(humaniseColumn('in-review'), 'In review');
    assert.equal(humaniseColumn('blocked'), 'Blocked');
  });

  it('handles empty input without throwing', () => {
    assert.equal(humaniseColumn(''), '');
    assert.equal(humaniseColumn(null), '');
  });
});

describe('laneLabel', () => {
  it('title-cases a lane and names the empty one', () => {
    assert.equal(laneLabel('thornotes'), 'Thornotes');
    assert.equal(laneLabel(''), NO_LANE_LABEL);
    assert.equal(laneLabel(null), NO_LANE_LABEL);
  });
});

describe('laneKeyOf', () => {
  it('returns the lane or the no-lane bucket', () => {
    assert.equal(laneKeyOf({ lane: 'Thornotes' }), 'Thornotes');
    assert.equal(laneKeyOf({ lane: '' }), NO_LANE_KEY);
    assert.equal(laneKeyOf({}), NO_LANE_KEY);
    assert.equal(laneKeyOf(null), NO_LANE_KEY);
  });
});

// ── buildBoardView ──────────────────────────────────────────────────────────

describe('buildBoardView', () => {
  it('keeps the declared column order and card row order', () => {
    const view = buildBoardView(board());
    assert.deepEqual(view.columns.map(c => c.name), DEFAULT_COLUMNS);
    assert.deepEqual(view.columns[0].cards.map(c => c.id), ['k_00000001', 'k_00000002']);
    assert.deepEqual(view.columns[5].cards.map(c => c.id), ['k_00000003', 'k_00000004']);
  });

  it('includes every declared column even when empty', () => {
    const view = buildBoardView({ id: 'b', title: 'B', columns: ['todo', 'done'], cards: [] });
    assert.deepEqual(view.columns.map(c => c.name), ['todo', 'done']);
    assert.equal(view.columns[0].cards.length, 0);
    assert.equal(view.totalCards, 0);
  });

  it('builds lanes sorted, with No lane last when used', () => {
    const view = buildBoardView(board());
    assert.deepEqual(view.lanes.map(l => l.key), ['Backitup', 'Thornotes', NO_LANE_KEY]);
    assert.equal(view.lanes[2].label, NO_LANE_LABEL);
    assert.equal(view.lanes[0].label, 'Backitup');
  });

  it('omits the No lane bucket when every card has a lane', () => {
    const b = board();
    b.cards = b.cards.filter(c => c.lane);
    const view = buildBoardView(b);
    assert.deepEqual(view.lanes.map(l => l.key), ['Backitup', 'Thornotes']);
  });

  it('counts a card whose column is not declared as stray and drops it', () => {
    const b = board();
    b.cards.push({ id: 'k_00000009', column: 'backlog', title: 'Lost' });
    const view = buildBoardView(b);
    assert.equal(view.stray, 1);
    assert.equal(view.totalCards, 4);
    for (const col of view.columns) {
      assert.ok(!col.cards.some(c => c.id === 'k_00000009'));
    }
  });

  it('survives null and malformed input', () => {
    assert.deepEqual(buildBoardView(null).columns, []);
    assert.deepEqual(buildBoardView(null).lanes, []);
    assert.equal(buildBoardView({}).totalCards, 0);
    assert.deepEqual(buildBoardView({ columns: null, cards: null }).columns, []);
  });

  it('keeps card fields intact', () => {
    const view = buildBoardView(board());
    const card = view.columns[0].cards[0];
    assert.equal(card.title, 'Fix login');
    assert.equal(card.priority, 50);
    assert.equal(card.owner, 'eng-manager');
    assert.deepEqual(card.tags, ['bug']);
    assert.equal(card.lane, 'Thornotes');
  });
});

// ── lane helpers ────────────────────────────────────────────────────────────

describe('laneColumnCards', () => {
  it('filters one column to one lane in row order', () => {
    const view = buildBoardView(board());
    assert.deepEqual(laneColumnCards(view, 'Thornotes', 'todo').map(c => c.id), ['k_00000001']);
    assert.deepEqual(laneColumnCards(view, 'Thornotes', 'done').map(c => c.id), ['k_00000004']);
    assert.deepEqual(laneColumnCards(view, 'Backitup', 'done'), []);
    assert.deepEqual(laneColumnCards(view, NO_LANE_KEY, 'done').map(c => c.id), ['k_00000003']);
  });

  it('returns empty for an unknown column or bad view', () => {
    const view = buildBoardView(board());
    assert.deepEqual(laneColumnCards(view, 'Thornotes', 'nope'), []);
    assert.deepEqual(laneColumnCards(null, 'Thornotes', 'todo'), []);
  });
});

describe('countLaneCards', () => {
  it('counts a lane across all columns', () => {
    const view = buildBoardView(board());
    assert.equal(countLaneCards(view, 'Thornotes'), 2);
    assert.equal(countLaneCards(view, 'Backitup'), 1);
    assert.equal(countLaneCards(view, NO_LANE_KEY), 1);
    assert.equal(countLaneCards(view, 'Missing'), 0);
    assert.equal(countLaneCards(null, 'Thornotes'), 0);
  });
});

describe('laneStatusBreakdown', () => {
  it('returns per-column counts for one lane, omitting zeroes', () => {
    const view = buildBoardView(board());
    assert.deepEqual(laneStatusBreakdown(view, 'Thornotes'), { todo: 1, done: 1 });
    assert.deepEqual(laneStatusBreakdown(view, 'Backitup'), { todo: 1 });
    assert.deepEqual(laneStatusBreakdown(view, NO_LANE_KEY), { done: 1 });
    assert.deepEqual(laneStatusBreakdown(view, 'Missing'), {});
  });
});

describe('formatLaneHeaderLabel', () => {
  it('appends a breakdown in column order', () => {
    const view = buildBoardView(board());
    const order = view.columns.map(c => c.name);
    const label = formatLaneHeaderLabel('Thornotes', 2, laneStatusBreakdown(view, 'Thornotes'), order);
    assert.equal(label, 'Thornotes · 2  —  1 todo · 1 done');
  });

  it('is just label · count without a breakdown', () => {
    assert.equal(formatLaneHeaderLabel('Thornotes', 0, {}, []), 'Thornotes · 0');
    assert.equal(formatLaneHeaderLabel('Thornotes', 0, null, []), 'Thornotes · 0');
  });
});

// ── add-ticket form helpers ─────────────────────────────────────────────────

describe('parsePriority', () => {
  it('parses integers and treats empty as null', () => {
    assert.deepEqual(parsePriority('50'), { value: 50 });
    assert.deepEqual(parsePriority(' 7 '), { value: 7 });
    assert.deepEqual(parsePriority(''), { value: null });
    assert.deepEqual(parsePriority(undefined), { value: null });
  });

  it('rejects non-integers', () => {
    assert.ok(parsePriority('high').error);
    assert.ok(parsePriority('1.5').error);
    assert.ok(parsePriority('12345').error);
  });
});

describe('buildAddCardBody', () => {
  it('builds the POST body, trimming and dropping empty optionals', () => {
    const out = buildAddCardBody({ title: '  Ship it ', column: 'todo', lane: ' Thornotes ', priority: '40' });
    assert.deepEqual(out, { body: { title: 'Ship it', column: 'todo', lane: 'Thornotes', priority: 40 } });
  });

  it('requires a title', () => {
    assert.ok(buildAddCardBody({ title: '   ', column: 'todo' }).error);
    assert.ok(buildAddCardBody({ column: 'todo' }).error);
  });

  it('passes a priority error through', () => {
    assert.ok(buildAddCardBody({ title: 'x', column: 'todo', priority: 'abc' }).error);
  });

  it('omits lane/priority/owner when empty', () => {
    const out = buildAddCardBody({ title: 'x', column: 'done', lane: '', priority: '', owner: ' ' });
    assert.deepEqual(out, { body: { title: 'x', column: 'done' } });
  });
});

// ── collapsible-lane state ──────────────────────────────────────────────────

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

describe('open-lane state helpers', () => {
  it('starts empty for missing or corrupt storage', () => {
    assert.deepEqual(loadOpenLanes(null), []);
    assert.deepEqual(loadOpenLanes({ getItem: () => null }), []);
    assert.deepEqual(loadOpenLanes({ getItem: () => 'not json' }), []);
    assert.deepEqual(loadOpenLanes({ getItem: () => '{"a":1}' }), []);
    assert.deepEqual(loadOpenLanes({ getItem: () => { throw new Error('denied'); } }), []);
  });

  it('round-trips through storage and dedupes', () => {
    const s = memStorage();
    saveOpenLanes(s, ['Thornotes', 'Thornotes', '', 3, 'Backitup']);
    assert.deepEqual(loadOpenLanes(s), ['Thornotes', 'Backitup']);
    assert.equal(s.getItem(BOARD_OPEN_LANES_KEY), JSON.stringify(['Thornotes', 'Backitup']));
  });

  it('toggleLane adds and removes without mutating the input', () => {
    const start = ['A'];
    const added = toggleLane(start, 'B');
    assert.deepEqual(added, ['A', 'B']);
    assert.deepEqual(start, ['A']);
    const removed = toggleLane(added, 'A');
    assert.deepEqual(removed, ['B']);
    assert.deepEqual(toggleLane(['A'], 'A'), []);
    assert.deepEqual(toggleLane(null, 'A'), ['A']);
    assert.deepEqual(toggleLane(['A'], ''), ['A']);
  });
});
