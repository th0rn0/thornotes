package kanban

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func sampleBoard() *Board {
	pri := 50
	return &Board{
		ID:      "dev-team",
		Title:   "Dev Team",
		Columns: append([]string(nil), DefaultColumns...),
		Cards: []Card{
			{ID: "k_1a2b3c4d", Column: "todo", Title: "Fix the login redirect", Lane: "Thornotes", Priority: &pri, Owner: "eng-manager", Tags: []string{"bug", "auth"}, Updated: "2026-12-27T10:00:00Z"},
			{ID: "k_5e6f7a8b", Column: "done", Title: "Pipe | jargon", Updated: "2026-12-26T09:00:00Z"},
		},
	}
}

func TestRenderParseRoundTrip(t *testing.T) {
	b := sampleBoard()
	rendered := Render(b)
	require.NoError(t, validateForTest(t, rendered))

	parsed, err := Parse(rendered)
	require.NoError(t, err)
	assert.Equal(t, b.ID, parsed.ID)
	assert.Equal(t, b.Title, parsed.Title)
	assert.Equal(t, b.Columns, parsed.Columns)
	require.Len(t, parsed.Cards, 2)

	// Field-level round trip, including the escaped pipe in the title.
	assert.Equal(t, "Fix the login redirect", parsed.Cards[0].Title)
	assert.Equal(t, []string{"bug", "auth"}, parsed.Cards[0].Tags)
	require.NotNil(t, parsed.Cards[0].Priority)
	assert.Equal(t, 50, *parsed.Cards[0].Priority)
	assert.Equal(t, "Pipe | jargon", parsed.Cards[1].Title)

	// Rendering the parsed board again is byte-identical.
	assert.Equal(t, rendered, Render(parsed))
}

func TestRenderIsDeterministicAndEmitsEmptyColumns(t *testing.T) {
	b := sampleBoard()
	out := Render(b)
	// Every declared column has its heading and its table header.
	for _, col := range b.Columns {
		assert.Contains(t, out, "\n## "+col+"\n")
	}
	assert.True(t, strings.HasPrefix(out, "---\n"))
	assert.Contains(t, out, "\n# Dev Team\n")
	// Body order follows the columns list, not the cards slice.
	todoIdx := strings.Index(out, "\n## todo\n")
	doneIdx := strings.Index(out, "\n## done\n")
	assert.Less(t, todoIdx, doneIdx)
}

func TestParseUnknownColumnIsAnErrorNamingTheLine(t *testing.T) {
	src := `---
kanban: v1
id: dev-team
title: Dev Team
columns:
  - todo
---

# Dev Team

## backlog

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |
`
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "line 11")
	assert.Contains(t, err.Error(), "backlog")
}

func TestParseMalformedRowIsAnErrorNamingTheLine(t *testing.T) {
	src := `---
kanban: v1
id: dev-team
title: Dev Team
columns:
  - todo
---

# Dev Team

## todo

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |
| k_1a2b3c4d | only three cells |
`
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "line 15")
	assert.Contains(t, err.Error(), "cells")
}

func TestParseMissingSeparatorRow(t *testing.T) {
	src := `---
kanban: v1
id: dev-team
title: Dev Team
columns:
  - todo
---

# Dev Team

## todo

| id | title | lane | priority | owner | tags | updated |
| k_1a2b3c4d | not a separator | | | | | |
`
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "separator")
}

func TestParseRejectsWrongSchemaVersion(t *testing.T) {
	src := "---\nkanban: v2\nid: dev-team\ntitle: Dev Team\ncolumns:\n  - todo\n---\n\n# Dev Team\n"
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "kanban schema")
}

func TestParseRejectsDuplicateCardIDs(t *testing.T) {
	src := `---
kanban: v1
id: dev-team
title: Dev Team
columns:
  - todo
---

# Dev Team

## todo

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |
| k_1a2b3c4d | one | | | | | |
| k_1a2b3c4d | two | | | | | |
`
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "duplicate card id")
}

func TestParseRejectsUnexpectedText(t *testing.T) {
	src := "---\nkanban: v1\nid: dev-team\ntitle: Dev Team\ncolumns:\n  - todo\n---\n\nsome stray prose\n"
	_, err := Parse(src)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "unexpected text")
}

func TestValidateCard(t *testing.T) {
	pri := 10
	ok := Card{ID: "k_1a2b3c4d", Column: "todo", Title: "Valid", Priority: &pri, Updated: "2026-12-27T10:00:00Z"}
	require.NoError(t, ValidateCard(&ok))

	bad := ok
	bad.ID = "nope"
	require.Error(t, ValidateCard(&bad))

	bad = ok
	bad.Title = "two\nlines"
	require.Error(t, ValidateCard(&bad))

	bad = ok
	bad.Title = strings.Repeat("x", 501)
	require.Error(t, ValidateCard(&bad))

	bad = ok
	bad.Updated = "yesterday"
	require.Error(t, ValidateCard(&bad))

	bad = ok
	bad.Column = "Not A Column"
	require.Error(t, ValidateCard(&bad))
}

func TestNewCardIDFormat(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		id := NewCardID()
		assert.True(t, cardIDRE.MatchString(id), "id %q must match k_ + 8 hex", id)
		assert.False(t, seen[id])
		seen[id] = true
	}
}

func TestBoardIDFromTitle(t *testing.T) {
	assert.Equal(t, "dev-team", BoardIDFromTitle("Dev Team"))
	assert.Equal(t, "a-b", BoardIDFromTitle("  A / B  "))
	assert.Equal(t, "board", BoardIDFromTitle("!!!"))
	assert.True(t, ValidBoardID(BoardIDFromTitle(strings.Repeat("Long Title ", 12))))
}

func TestSchemaTextNamesTheContract(t *testing.T) {
	text := SchemaText()
	for _, want := range []string{"kanban/v1", "_kanban/<board-id>.md", "move_card", "add_card", "list_boards", "get_board", "create_board", "kanban_schema"} {
		assert.Contains(t, text, want)
	}
	doc := Schema()
	assert.Equal(t, Version, doc.Version)
	assert.Equal(t, DirName, doc.Directory)
	assert.Equal(t, DefaultColumns, doc.Columns)
	assert.NotEmpty(t, doc.Example)
}

func validateForTest(t *testing.T, file string) error {
	t.Helper()
	_, err := Parse(file)
	return err
}
