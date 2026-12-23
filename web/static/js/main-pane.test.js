/* thornotes — main-pane test suite
   The board and a note are mutually exclusive main panes. #editor-pane stacks
   them in a column flex container, so leaving two displayed splits the pane in
   half — the bug was closing the board with a note open: toggleBoardView
   re-showed the empty state while the editor container was still display:flex,
   giving an empty state above the note. */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MAIN_PANES, resolveMainPane, paneVisibility } = require('./main-pane.js');

describe('resolveMainPane', () => {
  test('the board wins while it is open, even over an open note', () => {
    assert.equal(resolveMainPane({ boardOpen: true, hasNote: true }), 'board');
  });

  test('closing the board returns the open note, not the empty state', () => {
    assert.equal(resolveMainPane({ hasNote: true }), 'note');
  });

  test('an open note beats a folder view that was visited earlier', () => {
    assert.equal(resolveMainPane({ hasNote: true, hasFolderView: true }), 'note');
  });

  test('with the board closed and no note, a folder view shows', () => {
    assert.equal(resolveMainPane({ hasFolderView: true }), 'folder');
  });

  test('nothing open falls back to the empty state', () => {
    assert.equal(resolveMainPane({}), 'empty');
    assert.equal(resolveMainPane(), 'empty');
  });

  test('never returns anything outside the four panes', () => {
    for (const s of [{}, { boardOpen: true }, { hasNote: true }, { hasFolderView: true }]) {
      assert.ok(MAIN_PANES.includes(resolveMainPane(s)));
    }
  });
});

describe('paneVisibility', () => {
  test('each pane shows exactly itself and hides the other three', () => {
    for (const pane of MAIN_PANES) {
      const vis = paneVisibility(pane);
      const visible = [
        vis.empty !== 'none' ? 'empty' : null,
        vis.folder !== 'none' ? 'folder' : null,
        vis.board ? 'board' : null,
        vis.note !== 'none' ? 'note' : null,
      ].filter(Boolean);
      assert.deepEqual(visible, [pane], `${pane}: exactly one pane may be visible`);
    }
  });

  test('the board flag is a boolean, the rest are display strings', () => {
    const vis = paneVisibility('board');
    assert.equal(vis.board, true);
    assert.equal(vis.empty, 'none');
    assert.equal(vis.folder, 'none');
    assert.equal(vis.note, 'none');
  });

  test('the note pane shows the editor container as flex', () => {
    assert.equal(paneVisibility('note').note, 'flex');
  });

  test('an unknown pane is refused rather than hiding everything', () => {
    assert.throws(() => paneVisibility('split'), /unknown main pane/);
  });
});

describe('app.js wires every pane change through main-pane.js', () => {
  const appJs = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

  test('no code writes the four pane displays or board class directly', () => {
    const direct = /getElementById\(['"](empty-state|folder-view|board-view|editor-container)['"]\)\s*\.\s*(style\.display|classList)/g;
    const hits = appJs.match(direct) || [];
    assert.deepEqual(hits, [],
      'pane visibility must go through applyMainPane — a direct write is how the board closed onto two panes');
  });

  test('app.js applies the resolved pane after closing the board', () => {
    assert.match(appJs, /applyMainPane\(resolveMainPane\(/,
      'toggleBoardView must resolve the pane underneath the board instead of re-showing the empty state');
  });
});
