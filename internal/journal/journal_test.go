package journal

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseRenderRoundTrip(t *testing.T) {
	src := `---
journal: v1
id: main
name: Main
---

# Main

## 2026-12-27

Today's entry.

## 2026-12-26

An earlier entry.

- a bullet
`
	j, err := Parse(src)
	require.NoError(t, err)
	assert.Equal(t, "main", j.ID)
	assert.Equal(t, "Main", j.Name)
	require.Len(t, j.Entries, 2)
	assert.Equal(t, "2026-12-27", j.Entries[0].Date)
	assert.Equal(t, "Today's entry.", j.Entries[0].Content)
	assert.Equal(t, "2026-12-26", j.Entries[1].Date)
	assert.Contains(t, j.Entries[1].Content, "- a bullet")

	out := Render(j)
	again, err := Parse(out)
	require.NoError(t, err)
	assert.Equal(t, j, again)
	assert.Equal(t, out, Render(again), "render must be idempotent")
}

func TestParseErrors(t *testing.T) {
	cases := map[string]string{
		"no frontmatter": "## 2026-12-27\n\nbody\n",
		"wrong version":  "---\njournal: v2\nid: x\nname: X\n---\n",
		"bad id":         "---\njournal: v1\nid: Bad_ID\nname: X\n---\n",
		"bad date":       "---\njournal: v1\nid: x\nname: X\n---\n\n# X\n\n## yesterday\n\nbody\n",
		"duplicate date": "---\njournal: v1\nid: x\nname: X\n---\n\n# X\n\n## 2026-12-27\n\na\n\n## 2026-12-27\n\nb\n",
		"stray text":     "---\njournal: v1\nid: x\nname: X\n---\n\n# X\n\nstray\n",
	}
	for name, src := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Parse(src)
			require.Error(t, err)
			assert.True(t, strings.Contains(err.Error(), "line"), "error must carry a line number: %v", err)
		})
	}
}

func TestIDFromName(t *testing.T) {
	assert.Equal(t, "personal", IDFromName("Personal"))
	assert.Equal(t, "work-log", IDFromName("  Work Log!  "))
	assert.Equal(t, "journal", IDFromName("!!!"))
	assert.True(t, ValidJournalID(IDFromName("A very long name with lots of words and punctuation...")))
}
