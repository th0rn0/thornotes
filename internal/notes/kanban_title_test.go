package notes_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/th0rn0/thornotes/internal/kanban"
	"github.com/th0rn0/thornotes/internal/notes"
)

// A board title with a newline must be refused by the store before it writes
// the file: the rendered board would put the second half of the title on its
// own line and Parse would refuse it, leaving a 201-created board that is 500
// on GET and missing from ListBoards.
func TestKanban_CreateBoardRejectsMultilineTitle(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	for _, title := range []string{"Dev\nTeam", "Dev\rTeam", "Dev\r\nTeam"} {
		_, err := st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: title})
		require.Error(t, err, "title %q must be refused", title)
		assert.Contains(t, err.Error(), "single line")
	}

	// Nothing was written: no board directory and no board file.
	dir := filepath.Join(st.notesDir, "test-uuid", kanban.DirName)
	entries, err := os.ReadDir(dir)
	if !os.IsNotExist(err) {
		require.NoError(t, err)
		assert.Empty(t, entries, "a refused title must leave no file in _kanban/")
	}

	// And with an explicit id too.
	_, err = st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{ID: "dev-team", Title: "Dev\nTeam"})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "single line")

	boards, err := st.svc.ListBoards(ctx, st.userID, "test-uuid")
	require.NoError(t, err)
	assert.Empty(t, boards)
}

// Invariant: every board the store writes parses back. Titles that previously
// slipped near the boundary (pipe, heading marker, YAML specials) are accepted
// and readable.
func TestKanban_CreatedBoardsAlwaysReadBack(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	titles := []string{"Dev Team", "a | b", "## todo", "---", "O'Brien / R&D"}
	for i, title := range titles {
		id := "b" + string(rune('a'+i))
		_, err := st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{ID: id, Title: title})
		require.NoError(t, err, "title %q", title)

		got, err := st.svc.GetBoard(ctx, st.userID, "test-uuid", id)
		require.NoError(t, err, "title %q: the store wrote a board it cannot read back", title)
		assert.Equal(t, title, got.Title)

		boards, err := st.svc.ListBoards(ctx, st.userID, "test-uuid")
		require.NoError(t, err)
		found := false
		for _, b := range boards {
			if b.ID == id {
				found = true
			}
		}
		assert.True(t, found, "board %q missing from ListBoards", id)
	}
}
