/* thornotes — main pane selection
   #editor-pane holds four sibling panes — empty state, folder view, board view
   and the note editor — in a column flex container. Exactly one may be
   displayed at a time: two of them displayed is a split, which is what used to
   happen when the board closed with a note still open (the empty state came
   back above the editor). Pure functions; no DOM dependencies, so they run
   under Node for testing. */
'use strict';

const MAIN_PANES = ['empty', 'folder', 'board', 'note'];

/**
 * resolveMainPane: which single pane should be visible.
 * The board owns the pane while it is open; otherwise a note beats a folder
 * view, and with neither open the empty state shows.
 *
 * @param {{ boardOpen?: boolean, hasNote?: boolean, hasFolderView?: boolean }} state
 * @returns {'empty'|'folder'|'board'|'note'}
 */
function resolveMainPane(state) {
  const { boardOpen = false, hasNote = false, hasFolderView = false } = state || {};
  if (boardOpen) return 'board';
  if (hasNote) return 'note';
  if (hasFolderView) return 'folder';
  return 'empty';
}

/**
 * paneVisibility: the display state of each pane for one visible pane. Every
 * other pane is explicitly hidden — '' is the empty state's own flex default,
 * 'flex' is what the folder and note containers use, and the board is toggled
 * by its 'active' class rather than inline display.
 *
 * @param {'empty'|'folder'|'board'|'note'} pane
 * @returns {{ empty: string, folder: string, board: boolean, note: string }}
 */
function paneVisibility(pane) {
  if (!MAIN_PANES.includes(pane)) {
    throw new Error('unknown main pane: ' + pane);
  }
  return {
    empty: pane === 'empty' ? '' : 'none',
    folder: pane === 'folder' ? 'flex' : 'none',
    board: pane === 'board',
    note: pane === 'note' ? 'flex' : 'none',
  };
}

// CommonJS export for the Node.js test runner — no-op in browsers.
if (typeof module !== 'undefined') {
  module.exports = {
    MAIN_PANES,
    resolveMainPane,
    paneVisibility,
  };
}
