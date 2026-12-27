package kanban

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A board title is rendered into the "# <title>" heading line, so a newline
// would emit a line Parse cannot read back. The schema layer must refuse it
// before the store ever writes the file.
func TestValidateBoardRejectsMultilineTitle(t *testing.T) {
	for _, title := range []string{"Dev\nTeam", "Dev\rTeam", "Dev\r\nTeam"} {
		b := sampleBoard()
		b.Title = title
		err := ValidateBoard(b)
		require.Error(t, err, "title %q must be rejected", title)
		assert.Contains(t, err.Error(), "single line")
	}
}

func TestParseRejectsMultilineBoardTitleAtLine2(t *testing.T) {
	tmpl := `---
kanban: v1
id: dev-team
title: "Dev\nTeam"
columns:
  - todo
---

# Dev
Team
`
	_, err := Parse(tmpl)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "line 2")
	assert.Contains(t, err.Error(), "single line")

	// Same for the H1 title when the frontmatter parses (the H1 repeats the
	// title, so a split heading is only reachable via frontmatter — still, the
	// file must not be accepted silently).
	withCR := "---\nkanban: v1\nid: dev-team\ntitle: \"Dev\\rTeam\"\ncolumns:\n  - todo\n---\n"
	_, err = Parse(withCR)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "line 2")
}

// The schema's example is the file every MCP agent copies: it must be a
// canonical board the store itself could have written.
func TestSchemaExampleIsACanonicalBoard(t *testing.T) {
	b, err := Parse(exampleBoard)
	require.NoError(t, err, "the schema example must parse")
	assert.Equal(t, DefaultColumns, b.Columns)
	assert.Equal(t, "Dev Team", b.Title)
	assert.Equal(t, exampleBoard, Render(b), "Render must reproduce the example byte for byte")

	for _, col := range b.Columns {
		assert.Contains(t, exampleBoard, "\n## "+col+"\n", "example must have a section for declared column %q", col)
	}
}

// Invariant: every board ValidateBoard accepts renders to a file Parse reads
// back with the same title (the defect was "the store writes a file it cannot
// read").
func TestRenderProducesParseableBoardsForAwkwardTitles(t *testing.T) {
	titles := []string{
		"Dev Team",
		"a | b",
		"## todo",
		"# heading",
		"---",
		"| id | title |",
		"trailing \\",
		"quotes \"and\" 'apostrophes'",
		"unicode — em dash ✓",
		strings.Repeat("x", 200),
	}
	for _, title := range titles {
		b := sampleBoard()
		b.Title = title
		require.NoError(t, ValidateBoard(b), "title %q", title)
		parsed, err := Parse(Render(b))
		require.NoError(t, err, "title %q", title)
		assert.Equal(t, title, parsed.Title)
		assert.Equal(t, Render(b), Render(parsed), "title %q must round-trip", title)
	}
}

func TestSchemaDocumentsTheBoardTitleOneLineRule(t *testing.T) {
	doc := Schema()
	var titleField *Field
	for i := range doc.BoardFields {
		if doc.BoardFields[i].Name == "title" {
			titleField = &doc.BoardFields[i]
		}
	}
	require.NotNil(t, titleField, "Schema().BoardFields must document the board title")
	assert.True(t, titleField.Required)
	assert.Contains(t, titleField.Notes, "one line")

	text := SchemaText()
	assert.Contains(t, text, "Board `title` is one line")
	assert.Contains(t, text, "board title must be a single line")
	assert.Contains(t, text, "## Board fields")
}
