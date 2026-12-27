package notes_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/th0rn0/thornotes/internal/kanban"
	"github.com/th0rn0/thornotes/internal/notes"
)

func TestKanban_CreateBoardWritesProtectedFile(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	b, err := st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "Dev Team"})
	require.NoError(t, err)
	assert.Equal(t, "dev-team", b.ID)
	assert.Equal(t, kanban.DefaultColumns, b.Columns)

	// The JSON shape of an empty board is arrays, not nulls: a client that
	// iterates cards must not have to special-case null.
	raw2, err := json.Marshal(b)
	require.NoError(t, err)
	assert.Contains(t, string(raw2), `"cards":[]`)

	path := filepath.Join(st.notesDir, "test-uuid", kanban.DirName, "dev-team.md")
	raw, err := os.ReadFile(path)
	require.NoError(t, err, "the board file must exist on disk under _kanban")
	assert.Contains(t, string(raw), "kanban: v1")
	assert.Contains(t, string(raw), "# Dev Team")

	// Not a note, not a folder.
	items, err := st.svc.ListAllNotes(ctx, st.userID)
	require.NoError(t, err)
	assert.Empty(t, items)

	tree, err := st.svc.FolderTree(ctx, st.userID)
	require.NoError(t, err)
	assert.Empty(t, tree)

	// Reconcile must not pick it up either.
	_, err = st.svc.Reconcile(ctx, st.user)
	require.NoError(t, err)
	items, err = st.svc.ListAllNotes(ctx, st.userID)
	require.NoError(t, err)
	assert.Empty(t, items)
	tree, err = st.svc.FolderTree(ctx, st.userID)
	require.NoError(t, err)
	assert.Empty(t, tree)

	// A second board with the same id is a conflict.
	_, err = st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "Dev Team"})
	require.Error(t, err)
}

func TestKanban_ListAndGetBoard(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	boards, err := st.svc.ListBoards(ctx, st.userID, "test-uuid")
	require.NoError(t, err)
	assert.Empty(t, boards, "no _kanban directory yet is an empty list, not an error")

	_, err = st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "Second Board", ID: "second"})
	require.NoError(t, err)
	_, err = st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "First"})
	require.NoError(t, err)

	boards, err = st.svc.ListBoards(ctx, st.userID, "test-uuid")
	require.NoError(t, err)
	require.Len(t, boards, 2)
	assert.Equal(t, "first", boards[0].ID)
	assert.Equal(t, "second", boards[1].ID)

	got, err := st.svc.GetBoard(ctx, st.userID, "test-uuid", "second")
	require.NoError(t, err)
	assert.Equal(t, "Second Board", got.Title)

	_, err = st.svc.GetBoard(ctx, st.userID, "test-uuid", "nope")
	require.Error(t, err)

	_, err = st.svc.GetBoard(ctx, st.userID, "test-uuid", "../escape")
	require.Error(t, err)
}

func TestKanban_AddAndMoveCardUpdatesFile(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	_, err := st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "Dev Team"})
	require.NoError(t, err)

	pri := 50
	board, card, err := st.svc.AddCard(ctx, st.userID, "test-uuid", "dev-team", notes.AddCardInput{
		Title: "Fix the login | redirect", Column: "todo", Lane: "Thornotes", Priority: &pri, Owner: "eng-manager", Tags: []string{"bug"},
	})
	require.NoError(t, err)
	require.NotNil(t, card)
	assert.True(t, strings.HasPrefix(card.ID, "k_"))
	assert.Len(t, board.Cards, 1)

	path := filepath.Join(st.notesDir, "test-uuid", kanban.DirName, "dev-team.md")
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	text := string(raw)
	assert.Contains(t, text, "Fix the login \\| redirect")
	todoSection := sectionOf(text, "todo")
	assert.Contains(t, todoSection, card.ID)
	assert.NotContains(t, sectionOf(text, "done"), card.ID)

	// Add a second card in the same column so a move has a neighbour.
	_, second, err := st.svc.AddCard(ctx, st.userID, "test-uuid", "dev-team", notes.AddCardInput{Title: "Second card", Column: "todo"})
	require.NoError(t, err)

	moved, updated, err := st.svc.UpdateCard(ctx, st.userID, "test-uuid", "dev-team", card.ID, notes.CardPatch{Column: ptrString("done")})
	require.NoError(t, err)
	assert.Equal(t, "done", updated.Column)
	require.Len(t, moved.Cards, 2)
	require.Len(t, moved.ColumnCards("done"), 1)

	raw, err = os.ReadFile(path)
	require.NoError(t, err)
	text = string(raw)
	assert.Contains(t, sectionOf(text, "done"), card.ID)
	assert.NotContains(t, sectionOf(text, "todo"), card.ID)
	assert.Contains(t, sectionOf(text, "todo"), second.ID)

	// A move to an undeclared column is refused and leaves the file untouched.
	_, _, err = st.svc.UpdateCard(ctx, st.userID, "test-uuid", "dev-team", card.ID, notes.CardPatch{Column: ptrString("backlog")})
	require.Error(t, err)
	after, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Equal(t, text, string(after))

	// Position reorders inside a column.
	_, _, err = st.svc.UpdateCard(ctx, st.userID, "test-uuid", "dev-team", second.ID, notes.CardPatch{Column: ptrString("done"), Position: ptrInt(0)})
	require.NoError(t, err)
	final, err := st.svc.GetBoard(ctx, st.userID, "test-uuid", "dev-team")
	require.NoError(t, err)
	done := final.ColumnCards("done")
	require.Len(t, done, 2)
	assert.Equal(t, second.ID, done[0].ID)
	assert.Equal(t, card.ID, done[1].ID)

	// An unknown card id is a not-found error.
	_, _, err = st.svc.UpdateCard(ctx, st.userID, "test-uuid", "dev-team", "k_deadbeef", notes.CardPatch{Column: ptrString("done")})
	require.Error(t, err)
}

func TestKanban_ReservedDirNameRejectedAtTheBoundary(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	_, err := st.svc.CreateFolder(ctx, st.userID, "test-uuid", nil, kanban.DirName)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "reserved")

	_, err = st.svc.CreateFolder(ctx, st.userID, "test-uuid", nil, "_KANBAN")
	require.Error(t, err)

	// A note named _kanban is refused too — the title, not only a filename.
	_, err = st.svc.CreateNote(ctx, st.userID, "test-uuid", nil, kanban.DirName, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "reserved")

	// And a notes rename cannot land on the reserved title either.
	note, err := st.svc.CreateNote(ctx, st.userID, "test-uuid", nil, "Ordinary note", nil)
	require.NoError(t, err)
	err = st.svc.UpdateNoteMetadata(ctx, st.userID, "test-uuid", note.ID, "_KANBAN", nil)
	require.Error(t, err)

	// A board file on disk does not stop ordinary folders from working.
	_, err = st.svc.CreateFolder(ctx, st.userID, "test-uuid", nil, "Office")
	require.NoError(t, err)
}

func TestKanban_ReconcileSkipsKanbanDirectoryWithStrayRows(t *testing.T) {
	st := newTestStackFull(t)
	ctx := context.Background()

	_, err := st.svc.CreateBoard(ctx, st.userID, "test-uuid", notes.CreateBoardInput{Title: "Dev Team"})
	require.NoError(t, err)

	// Simulate a pre-existing DB row for a note under _kanban (created before
	// the directory was reserved). Reconcile must treat the subtree as unknown
	// and leave the row alone rather than deleting it as absent from disk.
	_, err = st.pool.WriteDB.ExecContext(ctx,
		`INSERT INTO folders (user_id, parent_id, name, disk_path) VALUES (?, NULL, ?, ?)`,
		st.userID, kanban.DirName, "test-uuid/"+kanban.DirName)
	require.NoError(t, err)
	var folderID int64
	require.NoError(t, st.pool.ReadDB.QueryRow(`SELECT id FROM folders WHERE disk_path = ?`, "test-uuid/"+kanban.DirName).Scan(&folderID))
	_, err = st.pool.WriteDB.ExecContext(ctx,
		`INSERT INTO notes (user_id, folder_id, title, slug, disk_path, content, content_hash, tags)
		 VALUES (?, ?, ?, ?, ?, ?, ?, '[]')`,
		st.userID, folderID, "Legacy", "legacy", "test-uuid/"+kanban.DirName+"/legacy.md", "# Legacy\n", "abc")
	require.NoError(t, err)

	_, err = st.svc.Reconcile(ctx, st.user)
	require.NoError(t, err)

	assert.Equal(t, 1, countRows(t, st, "notes"), "rows under _kanban must survive a reconcile")
	assert.Equal(t, 1, countRows(t, st, "folders"))
}

func sectionOf(file, column string) string {
	const prefix = "## "
	start := strings.Index(file, "\n"+prefix+column+"\n")
	if start < 0 {
		return ""
	}
	rest := file[start+1:]
	next := strings.Index(rest[len(prefix)+len(column)+2:], "\n## ")
	if next < 0 {
		return rest
	}
	return rest[:len(prefix)+len(column)+2+next]
}

func ptrString(s string) *string { return &s }
func ptrInt(i int) *int          { return &i }
