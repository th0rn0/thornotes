package kanban

import (
	"strings"
)

// Field describes one field in the schema document.
type Field struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Required bool   `json:"required"`
	Notes    string `json:"notes"`
}

// SchemaDoc is the machine-readable form of the kanban/v1 contract. It is what
// the kanban_schema MCP tool returns.
type SchemaDoc struct {
	Version     string   `json:"version"`
	Directory   string   `json:"directory"`
	FilePattern string   `json:"file_pattern"`
	Columns     []string `json:"default_columns"`
	BoardFields []Field  `json:"board_fields"`
	Fields      []Field  `json:"card_fields"`
	Tools       []string `json:"tools"`
	Example     string   `json:"example"`
}

// BoardFields documents the board-level fields (frontmatter and heading).
func BoardFields() []Field {
	return []Field{
		{Name: "id", Type: "string", Required: true, Notes: "board file id; [a-z0-9][a-z0-9-]{0,63}, unique per user"},
		{Name: "title", Type: "string", Required: true, Notes: "one line (newlines are rejected), like a card title"},
		{Name: "columns", Type: "string[]", Required: true, Notes: "ordered column names; default " + strings.Join(DefaultColumns, ", ")},
	}
}

// Schema returns the kanban/v1 schema document.
func Schema() SchemaDoc {
	return SchemaDoc{
		Version:     Version,
		Directory:   DirName,
		FilePattern: DirName + "/<board-id>.md",
		Columns:     append([]string(nil), DefaultColumns...),
		BoardFields: BoardFields(),
		Fields: []Field{
			{Name: "id", Type: "string", Required: true, Notes: "server-assigned k_ + 8 hex; stable across moves"},
			{Name: "title", Type: "string", Required: true, Notes: "one line, at most 500 characters"},
			{Name: "lane", Type: "string", Notes: "free-text swimlane; empty renders under \"No lane\""},
			{Name: "priority", Type: "integer", Notes: "higher sorts first; empty for none"},
			{Name: "owner", Type: "string", Notes: "free text"},
			{Name: "tags", Type: "string[]", Notes: "comma separated in the table cell"},
			{Name: "updated", Type: "string", Notes: "RFC3339 UTC timestamp, server-set on every write"},
		},
		Tools:   []string{"kanban_schema", "list_boards", "get_board", "create_board", "add_card", "move_card"},
		Example: exampleBoard,
	}
}

// exampleBoard is the canonical board file the store writes: every declared
// column has its section (empty columns included), so an agent copying the
// example produces a file Parse accepts and Render reproduces byte for byte.
const exampleBoard = `---
kanban: v1
id: dev-team
title: Dev Team
columns:
  - todo
  - ready
  - running
  - in-review
  - blocked
  - done
  - archived
---

# Dev Team

## todo

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |
| k_1a2b3c4d | Fix the login redirect | Thornotes | 50 | eng-manager | bug, auth | 2026-12-27T10:00:00Z |

## ready

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |

## running

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |

## in-review

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |

## blocked

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |

## done

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |

## archived

| id | title | lane | priority | owner | tags | updated |
| --- | --- | --- | --- | --- | --- | --- |
`

// SchemaText is the kanban/v1 contract as prose. It is sent verbatim in the MCP
// initialize response (the `instructions` field) and served as the
// `kanban://schema` resource, so every connecting agent gets the schema without
// having to ask for it.
func SchemaText() string {
	var sb strings.Builder
	sb.WriteString("# Thornotes kanban — schema kanban/" + Version + "\n\n")
	sb.WriteString("A kanban board is ONE markdown file: `" + DirName + "/<board-id>.md` in the user's notes root\n")
	sb.WriteString("(on disk `" + DirName + "/<board-id>.md` under the user's directory). `" + DirName + "` is a\n")
	sb.WriteString("reserved, protected directory: board files are NOT notes — they have no note id, are not in the\n")
	sb.WriteString("folder tree and are not full-text searchable. Read and change boards with the kanban tools\n")
	sb.WriteString("below; do not try to reach them with the note tools.\n\n")
	sb.WriteString("## File format\n\n")
	sb.WriteString("```markdown\n" + exampleBoard + "```\n\n")
	sb.WriteString("- Frontmatter: `kanban: v1`, `id` (`[a-z0-9][a-z0-9-]{0,63}`), `title`, `columns` (ordered list).\n")
	sb.WriteString("  Default columns: " + strings.Join(DefaultColumns, ", ") + ".\n")
	sb.WriteString("- Board `title` is one line, like a card title: a `\\r` or `\\n` in it is rejected\n")
	sb.WriteString("  (`board title must be a single line`), because the title is also the `# <title>` heading.\n")
	sb.WriteString("- Body: one `## <column>` section per declared column, in declaration order. Cards are rows of\n")
	sb.WriteString("  the GFM table inside their column's section; row order is card order.\n")
	sb.WriteString("- A card whose column is not declared, a malformed row, or a duplicate card id is a schema\n")
	sb.WriteString("  violation: the file fails to parse and the error names the line.\n")
	sb.WriteString("- A `|` inside a cell is written `\\|`; titles are single-line, at most 500 characters.\n\n")
	sb.WriteString("## Board fields\n\n")
	sb.WriteString("| field | type | required | meaning |\n|---|---|---|---|\n")
	for _, f := range Schema().BoardFields {
		req := "no"
		if f.Required {
			req = "yes"
		}
		sb.WriteString("| " + f.Name + " | " + f.Type + " | " + req + " | " + f.Notes + " |\n")
	}
	sb.WriteString("\n## Card fields\n\n")
	sb.WriteString("| field | type | required | meaning |\n|---|---|---|---|\n")
	for _, f := range Schema().Fields {
		req := "no"
		if f.Required {
			req = "yes"
		}
		sb.WriteString("| " + f.Name + " | " + f.Type + " | " + req + " | " + f.Notes + " |\n")
	}
	sb.WriteString("\n## Tools\n\n")
	sb.WriteString("- `kanban_schema` — this document (JSON: version, directory, default_columns, board_fields, card_fields, tools, example).\n")
	sb.WriteString("- `list_boards` — every board: id, title, columns, card count.\n")
	sb.WriteString("- `get_board` — one board with its columns and cards (argument: board id).\n")
	sb.WriteString("- `create_board` — create a board (title, optional id, optional columns).\n")
	sb.WriteString("- `add_card` — add a ticket to a column (board, title, column; optional lane, priority, owner, tags).\n")
	sb.WriteString("- `move_card` — move a ticket to another column, optionally at a 0-based position\n")
	sb.WriteString("  (board, card_id, column, position); also edits title, lane, priority, owner, tags.\n")
	sb.WriteString("- write tools require a readwrite API token.\n")
	return sb.String()
}

// BoardIDFromTitle derives a board id from a display title.
func BoardIDFromTitle(title string) string {
	var b strings.Builder
	lastDash := true
	for _, r := range strings.ToLower(title) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			if b.Len() < 64 {
				b.WriteRune(r)
				lastDash = false
			}
		case !lastDash:
			if b.Len() < 64 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	id := strings.Trim(b.String(), "-")
	if id == "" {
		return "board"
	}
	return id
}
