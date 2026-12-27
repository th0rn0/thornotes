package handler_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// POST /api/v1/kanban/boards with a newline in the title must 400 and leave no
// board file behind — the defect was a 201 followed by a 500 on GET and a board
// silently missing from the list.
func TestKanbanHTTP_RejectsMultilineBoardTitle(t *testing.T) {
	c := newTestClient(t)
	c.registerAndLogin(t)

	for _, title := range []string{"Dev\nTeam", "Dev\rTeam"} {
		resp := c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"title": title})
		var body map[string]interface{}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
		resp.Body.Close()
		assert.Equal(t, http.StatusBadRequest, resp.StatusCode, "title %q must be refused", title)
		assert.Contains(t, body["error"], "single line")
	}

	// Nothing was created: the list is empty and the derived id is a 404.
	assert.Empty(t, findKanbanFiles(t, c.notesDir), "a refused title must write no board file")

	resp := c.do(t, http.MethodGet, "/api/v1/kanban/boards", nil)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var boards []map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&boards))
	resp.Body.Close()
	assert.Empty(t, boards)

	resp = c.do(t, http.MethodGet, "/api/v1/kanban/boards/dev-team", nil)
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	resp.Body.Close()

	// With an explicit id the guard still applies.
	resp = c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"id": "dev-team", "title": "Dev\nTeam"})
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()
	assert.Empty(t, findKanbanFiles(t, c.notesDir))

	// A valid title on the same id still works afterwards.
	resp = c.do(t, http.MethodPost, "/api/v1/kanban/boards", map[string]interface{}{"id": "dev-team", "title": "Dev Team"})
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	resp.Body.Close()
	resp = c.do(t, http.MethodGet, "/api/v1/kanban/boards/dev-team", nil)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	resp.Body.Close()
}

// The MCP create_board tool goes through the same service guard, so an agent
// gets a refusal instead of a board file it cannot read back.
func TestKanbanMCP_RejectsMultilineBoardTitle(t *testing.T) {
	m := newMCPClient(t)
	sessionID := m.initialize(t)

	resp := m.post(t, rpc(1, "tools/call", map[string]interface{}{
		"name":      "create_board",
		"arguments": map[string]interface{}{"title": "Dev\nTeam"},
	}), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var out map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
	resp.Body.Close()
	require.NotNil(t, out["error"], "create_board with a newline title must return an error")
	errObj, _ := out["error"].(map[string]interface{})
	msg, _ := errObj["message"].(string)
	assert.Contains(t, msg, "single line")
	assert.Empty(t, findKanbanFiles(t, m.notesDir), "a refused title must write no board file")

	// get_board on the would-be id is a not-found error, not a 500.
	resp = m.post(t, rpc(2, "tools/call", map[string]interface{}{
		"name":      "get_board",
		"arguments": map[string]interface{}{"board": "dev-team"},
	}), sessionID)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var getOut map[string]interface{}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&getOut))
	resp.Body.Close()
	assert.NotNil(t, getOut["error"])
}
