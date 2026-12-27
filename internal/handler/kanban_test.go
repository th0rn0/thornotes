package handler_test

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// findKanbanFiles returns every file under any _kanban directory in the test's
// notes root — the on-disk evidence for the board API.
func findKanbanFiles(t *testing.T, notesDir string) []string {
	t.Helper()
	var out []string
	err := filepath.WalkDir(notesDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() && filepath.Base(filepath.Dir(path)) == "_kanban" {
			out = append(out, path)
		}
		return nil
	})
	require.NoError(t, err)
	return out
}

func TestKanbanHTTP_Schema(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	resp := c.do(t, http.MethodGet, "/api/v1/kanban/schema", nil)
	defer resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var schema map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&schema))
	assert.Equal(t, "v1", schema["version"])
	assert.Equal(t, "_kanban", schema["directory"])
	assert.Equal(t, "_kanban/<board-id>.md", schema["file_pattern"])
	assert.NotEmpty(t, schema["default_columns"])
	assert.NotEmpty(t, schema["tools"])
}

func TestKanbanHTTP_RequiresSession(t *testing.T) {
	c := newTestClient(t)
	resp := c.do(t, http.MethodGet, "/api/v1/kanban/boards", nil)
	defer resp.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestKanbanHTTP_BoardLifecycleWritesMarkdown(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	// No boards to start with.
	resp := c.do(t, http.MethodGet, "/api/v1/kanban/boards", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var boards []map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&boards))
	resp.Body.Close()
	assert.Empty(t, boards)

	// Create a board.
	resp = c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"title": "Dev Team"})
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var board map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&board))
	resp.Body.Close()
	assert.Equal(t, "dev-team", board["id"])
	assert.Len(t, board["columns"], 7)

	// Add a ticket.
	resp = c.do(t, http.MethodPost, "/api/v1/kanban/boards/dev-team/cards", map[string]interface{}{
		"title": "First ticket", "column": "todo", "lane": "Thornotes", "priority": 40, "owner": "eng-manager", "tags": []string{"bug"},
	})
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var card map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&card))
	resp.Body.Close()
	cardID, _ := card["id"].(string)
	require.True(t, strings.HasPrefix(cardID, "k_"), "card id must be server-assigned, got %q", cardID)
	assert.Equal(t, "todo", card["column"])

	// The markdown file exists on disk under _kanban and carries the card.
	files := findKanbanFiles(t, c.notesDir)
	require.Len(t, files, 1)
	assert.True(t, strings.HasSuffix(files[0], filepath.Join("_kanban", "dev-team.md")), "unexpected board path %s", files[0])
	raw, err := os.ReadFile(files[0])
	require.NoError(t, err)
	assert.Contains(t, string(raw), "kanban: v1")
	assert.Contains(t, string(raw), "First ticket")
	assert.Contains(t, string(raw), "\n## todo\n")

	// Move the ticket to done.
	resp = c.do(t, http.MethodPatch, "/api/v1/kanban/boards/dev-team/cards/"+cardID, map[string]interface{}{"column": "done"})
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var moved map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&moved))
	resp.Body.Close()
	assert.Equal(t, "done", moved["column"])

	// The file on disk moved with it.
	raw, err = os.ReadFile(files[0])
	require.NoError(t, err)
	todoIdx := strings.Index(string(raw), "\n## todo\n")
	doneIdx := strings.Index(string(raw), "\n## done\n")
	require.Greater(t, todoIdx, -1)
	require.Greater(t, doneIdx, -1)
	cardIdx := strings.Index(string(raw), cardID)
	assert.Greater(t, cardIdx, doneIdx, "card row must sit under the done heading")
	assert.Less(t, todoIdx, doneIdx)

	// GET the board returns the card in done.
	resp = c.do(t, http.MethodGet, "/api/v1/kanban/boards/dev-team", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var fetched struct {
		Columns []string `json:"columns"`
		Cards   []struct {
			ID     string `json:"id"`
			Column string `json:"column"`
		} `json:"cards"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&fetched))
	resp.Body.Close()
	require.Len(t, fetched.Cards, 1)
	assert.Equal(t, "done", fetched.Cards[0].Column)

	// Board files are neither notes nor folders. (A fresh account carries the
	// seeded "Getting Started" note, so assert on the board's own content.)
	resp = c.do(t, http.MethodGet, "/api/v1/notes/all", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var notes []map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&notes))
	resp.Body.Close()
	for _, n := range notes {
		assert.NotContains(t, n["title"], "First ticket", "a board card must not appear as a note")
		assert.NotContains(t, n["title"], "Dev Team", "a board file must not be indexed as a note")
	}

	resp = c.do(t, http.MethodGet, "/api/v1/folders", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var folders []map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&folders))
	resp.Body.Close()
	for _, f := range folders {
		assert.NotEqual(t, "_kanban", f["name"], "the reserved kanban directory must never appear in the folder tree")
	}

	// Unknown board → 404; unknown column → 400; unknown card → 404.
	resp = c.do(t, http.MethodGet, "/api/v1/kanban/boards/nope", nil)
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	resp.Body.Close()

	resp = c.do(t, http.MethodPost, "/api/v1/kanban/boards/dev-team/cards", map[string]interface{}{"title": "Nope", "column": "backlog"})
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()

	resp = c.do(t, http.MethodPatch, "/api/v1/kanban/boards/dev-team/cards/k_deadbeef", map[string]interface{}{"column": "done"})
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	resp.Body.Close()
}

func TestKanbanHTTP_WriteRequiresCSRF(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	saved := c.csrfToken
	c.csrfToken = ""
	resp := c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"title": "No CSRF"})
	defer resp.Body.Close()
	assert.Equal(t, http.StatusForbidden, resp.StatusCode)

	// With the token back the same call works.
	c.csrfToken = saved
	resp2 := c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"title": "With CSRF"})
	defer resp2.Body.Close()
	assert.Equal(t, http.StatusCreated, resp2.StatusCode)
}

func TestKanbanHTTP_RejectsReservedFolderName(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	resp := c.do(t, http.MethodPost, "/api/v1/folders", map[string]interface{}{"name": "_kanban"})
	defer resp.Body.Close()
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

// TestKanbanHTTP_WriteNotifiesSSE pins the real-time half: a board write emits
// kanban_changed on the user's SSE hub channel.
func TestKanbanHTTP_WriteNotifiesSSE(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	resp := c.do(t, http.MethodGet, "/api/v1/auth/me", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var me struct {
		ID int64 `json:"id"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&me))
	resp.Body.Close()

	ch, unsub := c.hub.Subscribe(me.ID)
	defer unsub()

	create := c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"title": "SSE Board"})
	require.Equal(t, http.StatusCreated, create.StatusCode)
	create.Body.Close()

	select {
	case ev := <-ch:
		assert.Equal(t, "kanban_changed", ev)
	case <-time.After(2 * time.Second):
		t.Fatal("expected a kanban_changed event after creating a board")
	}
}

func TestKanbanMCP_SchemaInInitializeToolsAndResource(t *testing.T) {
	m := newMCPClient(t)

	// initialize carries the schema verbatim as instructions.
	resp := m.post(t, rpc(1, "initialize", map[string]interface{}{}), "")
	require.Equal(t, http.StatusOK, resp.StatusCode)
	sessionID := resp.Header.Get("Mcp-Session-Id")
	require.NotEmpty(t, sessionID)
	var initResult map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&initResult))
	resp.Body.Close()
	res := initResult["result"].(map[string]interface{})
	instructions, _ := res["instructions"].(string)
	require.NotEmpty(t, instructions, "initialize must carry the kanban schema in instructions")
	assert.Contains(t, instructions, "kanban/v1")
	assert.Contains(t, instructions, "_kanban/<board-id>.md")
	assert.Contains(t, instructions, "move_card")
	assert.Contains(t, instructions, "add_card")

	// tools/list lists the board tools.
	resp = m.post(t, rpc(2, "tools/list", nil), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var toolsResult map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&toolsResult))
	resp.Body.Close()
	names := map[string]bool{}
	for _, raw := range toolsResult["result"].(map[string]interface{})["tools"].([]interface{}) {
		names[raw.(map[string]interface{})["name"].(string)] = true
	}
	for _, want := range []string{"kanban_schema", "list_boards", "get_board", "create_board", "add_card", "move_card"} {
		assert.True(t, names[want], "tool %q missing from tools/list", want)
	}

	// resources/list includes kanban://schema; resources/read serves it.
	resp = m.post(t, rpc(3, "resources/list", nil), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var resList map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&resList))
	resp.Body.Close()
	found := false
	for _, raw := range resList["result"].(map[string]interface{})["resources"].([]interface{}) {
		if raw.(map[string]interface{})["uri"] == "kanban://schema" {
			found = true
		}
	}
	assert.True(t, found, "kanban://schema must be listed in resources/list")

	resp = m.post(t, rpc(4, "resources/read", map[string]interface{}{"uri": "kanban://schema"}), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var resRead map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&resRead))
	resp.Body.Close()
	contents := resRead["result"].(map[string]interface{})["contents"].([]interface{})
	text := contents[0].(map[string]interface{})["text"].(string)
	assert.Contains(t, text, "kanban/v1")

	// kanban_schema returns JSON.
	resp = m.post(t, rpc(5, "tools/call", map[string]interface{}{"name": "kanban_schema", "arguments": map[string]interface{}{}}), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var schemaCall map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&schemaCall))
	resp.Body.Close()
	schemaText := schemaCall["result"].(map[string]interface{})["content"].([]interface{})[0].(map[string]interface{})["text"].(string)
	var schemaDoc map[string]interface{}
	require.NoError(t, json.Unmarshal([]byte(schemaText), &schemaDoc))
	assert.Equal(t, "v1", schemaDoc["version"])
}

func TestKanbanMCP_AddAndMoveCardThroughTools(t *testing.T) {
	m := newMCPClient(t)
	sessionID := m.initialize(t)

	call := func(id int, name string, args map[string]interface{}) map[string]interface{} {
		t.Helper()
		resp := m.post(t, rpc(id, "tools/call", map[string]interface{}{"name": name, "arguments": args}), sessionID)
		defer resp.Body.Close()
		require.Equal(t, http.StatusOK, resp.StatusCode)
		var out map[string]interface{}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
		return out
	}
	toolJSON := func(out map[string]interface{}) map[string]interface{} {
		t.Helper()
		require.Nil(t, out["error"], "tool call returned an error: %v", out["error"])
		text := out["result"].(map[string]interface{})["content"].([]interface{})[0].(map[string]interface{})["text"].(string)
		var doc map[string]interface{}
		require.NoError(t, json.Unmarshal([]byte(text), &doc))
		return doc
	}

	// create_board
	created := toolJSON(call(10, "create_board", map[string]interface{}{"title": "MCP Board"}))
	assert.Equal(t, "mcp-board", created["id"])

	// add_card
	card := toolJSON(call(11, "add_card", map[string]interface{}{
		"board": "mcp-board", "title": "Ship it", "column": "todo", "lane": "Thornotes", "priority": 60,
	}))
	cardID, _ := card["id"].(string)
	require.True(t, strings.HasPrefix(cardID, "k_"))
	assert.Equal(t, "todo", card["column"])

	// move_card
	moved := toolJSON(call(12, "move_card", map[string]interface{}{
		"board": "mcp-board", "card_id": cardID, "column": "running",
	}))
	assert.Equal(t, "running", moved["column"])

	// list_boards / get_board reflect it
	board := toolJSON(call(13, "get_board", map[string]interface{}{"board": "mcp-board"}))
	cards := board["cards"].([]interface{})
	require.Len(t, cards, 1)
	assert.Equal(t, "running", cards[0].(map[string]interface{})["column"])

	listOut := call(14, "list_boards", map[string]interface{}{})
	require.Nil(t, listOut["error"])
	listText := listOut["result"].(map[string]interface{})["content"].([]interface{})[0].(map[string]interface{})["text"].(string)
	var boards []map[string]interface{}
	require.NoError(t, json.Unmarshal([]byte(listText), &boards))
	require.Len(t, boards, 1)
	assert.Equal(t, "mcp-board", boards[0]["id"])

	// The markdown file on disk shows the move.
	files := findKanbanFiles(t, m.notesDir)
	require.Len(t, files, 1)
	raw, err := os.ReadFile(files[0])
	require.NoError(t, err)
	text := string(raw)
	runIdx := strings.Index(text, "\n## running\n")
	todoIdx := strings.Index(text, "\n## todo\n")
	cardIdx := strings.Index(text, cardID)
	require.Greater(t, runIdx, -1)
	require.Greater(t, cardIdx, -1)
	assert.Greater(t, cardIdx, runIdx, "card row must sit under the running heading")
	assert.Less(t, todoIdx, runIdx)
}
