// Package kanban defines the kanban/v1 board schema: a board is one markdown
// file under the reserved _kanban directory of a user's notes root.
//
// The file is the single source of truth for a board's columns and cards. This
// package is pure: Parse, Render, validation and the schema document that the
// MCP server hands to every connecting agent. Storage lives in internal/notes.
package kanban

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const (
	// Version is the schema generation written into every board file.
	Version = "v1"
	// DirName is the reserved directory, one level below a user's notes root,
	// that holds board files. It is skipped by reconcile, never appears in the
	// folder tree and is refused as a folder or note name at the API boundary.
	DirName = "_kanban"
)

// DefaultColumns is the column set a board gets when it does not declare its
// own. The order is the display order.
var DefaultColumns = []string{"todo", "ready", "running", "in-review", "blocked", "done", "archived"}

var (
	boardIDRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	columnRE  = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)
	cardIDRE  = regexp.MustCompile(`^k_[0-9a-f]{8}$`)
)

const maxTitleLen = 500

// ValidBoardID reports whether id may name a board file.
func ValidBoardID(id string) bool { return boardIDRE.MatchString(id) }

// ValidColumn reports whether name may name a column.
func ValidColumn(name string) bool { return columnRE.MatchString(name) }

// Card is one row of a column's table.
type Card struct {
	ID       string   `json:"id"`
	Column   string   `json:"column"`
	Title    string   `json:"title"`
	Lane     string   `json:"lane,omitempty"`
	Priority *int     `json:"priority,omitempty"`
	Owner    string   `json:"owner,omitempty"`
	Tags     []string `json:"tags,omitempty"`
	Updated  string   `json:"updated,omitempty"`
}

// Board is a parsed board file. Cards are stored in column order and then in
// the row order they appear in the file.
type Board struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Columns []string `json:"columns"`
	Cards   []Card   `json:"cards"`
}

// frontmatter is the YAML block at the top of a board file.
type frontmatter struct {
	Kanban  string   `yaml:"kanban"`
	ID      string   `yaml:"id"`
	Title   string   `yaml:"title"`
	Columns []string `yaml:"columns"`
}

// NewCardID returns a fresh server-assigned card id.
func NewCardID() string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return "k_" + hex.EncodeToString(b[:])
}

// Timestamp formats t for the updated field.
func Timestamp(t time.Time) string {
	return t.UTC().Truncate(time.Second).Format(time.RFC3339)
}

// ValidateCard checks a single card against the schema.
func ValidateCard(c *Card) error {
	if !cardIDRE.MatchString(c.ID) {
		return fmt.Errorf("invalid card id %q (want k_ followed by 8 hex digits)", c.ID)
	}
	if strings.TrimSpace(c.Title) == "" {
		return fmt.Errorf("card %s: title is required", c.ID)
	}
	if len(c.Title) > maxTitleLen {
		return fmt.Errorf("card %s: title is longer than %d characters", c.ID, maxTitleLen)
	}
	if strings.ContainsAny(c.Title, "\r\n") {
		return fmt.Errorf("card %s: title must be a single line", c.ID)
	}
	if !ValidColumn(c.Column) {
		return fmt.Errorf("card %s: invalid column %q", c.ID, c.Column)
	}
	if c.Updated != "" {
		if _, err := time.Parse(time.RFC3339, c.Updated); err != nil {
			return fmt.Errorf("card %s: updated %q is not RFC3339", c.ID, c.Updated)
		}
	}
	return nil
}

// ValidateBoard checks a board, including that every card sits in a declared
// column and that card ids are unique.
func ValidateBoard(b *Board) error {
	if b == nil {
		return fmt.Errorf("board is nil")
	}
	if !ValidBoardID(b.ID) {
		return fmt.Errorf("invalid board id %q (want [a-z0-9][a-z0-9-]{0,63})", b.ID)
	}
	if strings.TrimSpace(b.Title) == "" {
		return fmt.Errorf("board title is required")
	}
	// Render writes the title into the "# <title>" heading line, so a newline
	// would emit a line Parse cannot read back. Reject it here and in Parse so
	// the store never writes a board file it cannot parse.
	if strings.ContainsAny(b.Title, "\r\n") {
		return fmt.Errorf("board title must be a single line")
	}
	if len(b.Columns) == 0 {
		return fmt.Errorf("board must declare at least one column")
	}
	cols := make(map[string]bool, len(b.Columns))
	for _, c := range b.Columns {
		if !ValidColumn(c) {
			return fmt.Errorf("invalid column name %q", c)
		}
		if cols[c] {
			return fmt.Errorf("duplicate column %q", c)
		}
		cols[c] = true
	}
	seen := make(map[string]bool, len(b.Cards))
	for i := range b.Cards {
		c := &b.Cards[i]
		if err := ValidateCard(c); err != nil {
			return err
		}
		if !cols[c.Column] {
			return fmt.Errorf("card %s sits in undeclared column %q", c.ID, c.Column)
		}
		if seen[c.ID] {
			return fmt.Errorf("duplicate card id %s", c.ID)
		}
		seen[c.ID] = true
	}
	return nil
}

// FindCard returns the index of the card with id, or -1.
func (b *Board) FindCard(id string) int {
	for i := range b.Cards {
		if b.Cards[i].ID == id {
			return i
		}
	}
	return -1
}

// ColumnCards returns the cards in one column, in row order.
func (b *Board) ColumnCards(column string) []Card {
	out := make([]Card, 0)
	for _, c := range b.Cards {
		if c.Column == column {
			out = append(out, c)
		}
	}
	return out
}

// Parse decodes a kanban/v1 board file. Errors carry the 1-based file line
// where the problem was found.
func Parse(content string) (*Board, error) {
	content = strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(content, "\n")

	if len(lines) == 0 || strings.TrimRight(lines[0], " \t") != "---" {
		return nil, fmt.Errorf("line 1: a kanban board file must start with a --- frontmatter block")
	}
	end := -1
	for i := 1; i < len(lines); i++ {
		if strings.TrimRight(lines[i], " \t") == "---" {
			end = i
			break
		}
	}
	if end < 0 {
		return nil, fmt.Errorf("line 1: frontmatter block is not closed with ---")
	}

	var fm frontmatter
	if err := yaml.Unmarshal([]byte(strings.Join(lines[1:end], "\n")), &fm); err != nil {
		return nil, fmt.Errorf("line 2: frontmatter: %w", err)
	}
	b := &Board{ID: fm.ID, Title: fm.Title, Columns: fm.Columns, Cards: []Card{}}
	if fm.Kanban != Version {
		return nil, fmt.Errorf("line 2: kanban schema must be %q, found %q", Version, fm.Kanban)
	}
	if !ValidBoardID(b.ID) {
		return nil, fmt.Errorf("line 2: invalid board id %q", b.ID)
	}
	if strings.TrimSpace(b.Title) == "" {
		return nil, fmt.Errorf("line 2: board title is required")
	}
	if strings.ContainsAny(b.Title, "\r\n") {
		return nil, fmt.Errorf("line 2: board title must be a single line")
	}
	if len(b.Columns) == 0 {
		return nil, fmt.Errorf("line 2: columns must list at least one column")
	}
	declared := make(map[string]bool, len(b.Columns))
	for _, c := range b.Columns {
		if !ValidColumn(c) {
			return nil, fmt.Errorf("line 2: invalid column name %q", c)
		}
		if declared[c] {
			return nil, fmt.Errorf("line 2: duplicate column %q", c)
		}
		declared[c] = true
	}

	curCol := ""
	var headerNames []string
	sepSeen := false
	inTable := false
	seenID := map[string]int{}

	closeTable := func() {
		inTable = false
		headerNames = nil
		sepSeen = false
	}

	for i := end + 1; i < len(lines); i++ {
		lineNo := i + 1
		trimmed := strings.TrimSpace(lines[i])

		if inTable && strings.HasPrefix(trimmed, "|") {
			cells := splitRow(trimmed)
			if !sepSeen {
				if !isSeparatorRow(cells) {
					return nil, fmt.Errorf("line %d: expected a | --- | separator row under the card table header", lineNo)
				}
				sepSeen = true
				continue
			}
			if len(cells) != len(headerNames) {
				return nil, fmt.Errorf("line %d: row has %d cells, the table header has %d", lineNo, len(cells), len(headerNames))
			}
			card, err := cardFromRow(cells, headerNames, curCol)
			if err != nil {
				return nil, fmt.Errorf("line %d: %w", lineNo, err)
			}
			if first, dup := seenID[card.ID]; dup {
				return nil, fmt.Errorf("line %d: duplicate card id %s (first seen on line %d)", lineNo, card.ID, first)
			}
			seenID[card.ID] = lineNo
			if !declared[card.Column] {
				return nil, fmt.Errorf("line %d: card %s sits in undeclared column %q", lineNo, card.ID, card.Column)
			}
			b.Cards = append(b.Cards, card)
			continue
		}
		if inTable {
			closeTable()
		}

		switch {
		case trimmed == "":
			continue
		case strings.HasPrefix(trimmed, "## "):
			name := strings.TrimSpace(strings.TrimPrefix(trimmed, "## "))
			if !declared[name] {
				return nil, fmt.Errorf("line %d: column %q is not declared in the frontmatter columns list", lineNo, name)
			}
			curCol = name
		case strings.HasPrefix(trimmed, "# "):
			// The H1 repeats the board title; nothing to parse.
		case strings.HasPrefix(trimmed, "|"):
			if curCol == "" {
				return nil, fmt.Errorf("line %d: card table outside any ## column section", lineNo)
			}
			names := splitRow(trimmed)
			if err := validateHeader(names); err != nil {
				return nil, fmt.Errorf("line %d: %w", lineNo, err)
			}
			inTable = true
			sepSeen = false
			headerNames = names
		default:
			return nil, fmt.Errorf("line %d: unexpected text outside a card table: %q", lineNo, trimmed)
		}
	}
	if inTable && !sepSeen {
		return nil, fmt.Errorf("line %d: card table header is missing its | --- | separator row", len(lines))
	}

	if err := ValidateBoard(b); err != nil {
		return nil, fmt.Errorf("line 2: %w", err)
	}
	return b, nil
}

// validateHeader checks that the table header names the required fields.
func validateHeader(names []string) error {
	hasID, hasTitle := false, false
	for _, n := range names {
		switch n {
		case "id":
			hasID = true
		case "title":
			hasTitle = true
		case "lane", "priority", "owner", "tags", "updated":
		default:
			return fmt.Errorf("unknown card column %q (want id, title, lane, priority, owner, tags, updated)", n)
		}
	}
	if !hasID || !hasTitle {
		return fmt.Errorf("card table header must include id and title")
	}
	return nil
}

func cardFromRow(cells, header []string, column string) (Card, error) {
	c := Card{Column: column}
	for i, name := range header {
		v := cells[i]
		switch name {
		case "id":
			c.ID = v
		case "title":
			c.Title = v
		case "lane":
			c.Lane = v
		case "priority":
			if v != "" {
				n, err := strconv.Atoi(v)
				if err != nil {
					return c, fmt.Errorf("priority %q is not an integer", v)
				}
				c.Priority = &n
			}
		case "owner":
			c.Owner = v
		case "tags":
			c.Tags = parseTags(v)
		case "updated":
			c.Updated = v
		}
	}
	if err := ValidateCard(&c); err != nil {
		return c, err
	}
	return c, nil
}

func parseTags(v string) []string {
	if strings.TrimSpace(v) == "" {
		return nil
	}
	var out []string
	for _, t := range strings.Split(v, ",") {
		t = strings.TrimSpace(t)
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

// splitRow splits a GFM table row on unescaped pipes, unescaping \| and \\.
func splitRow(line string) []string {
	s := strings.TrimSpace(line)
	s = strings.TrimPrefix(s, "|")
	if strings.HasSuffix(s, "|") && !strings.HasSuffix(s, "\\|") {
		s = s[:len(s)-1]
	}
	var cells []string
	var cur strings.Builder
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == '\\' && i+1 < len(s) {
			n := s[i+1]
			if n == '|' || n == '\\' {
				cur.WriteByte(n)
				i++
				continue
			}
		}
		if ch == '|' {
			cells = append(cells, strings.TrimSpace(cur.String()))
			cur.Reset()
			continue
		}
		cur.WriteByte(ch)
	}
	cells = append(cells, strings.TrimSpace(cur.String()))
	return cells
}

func isSeparatorRow(cells []string) bool {
	if len(cells) == 0 {
		return false
	}
	for _, c := range cells {
		c = strings.TrimSpace(c)
		c = strings.TrimPrefix(c, ":")
		c = strings.TrimSuffix(c, ":")
		if len(c) < 3 || strings.Trim(c, "-") != "" {
			return false
		}
	}
	return true
}

func escapeCell(s string) string {
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, "|", "\\|")
	return s
}

// Render writes a board in the canonical kanban/v1 layout. The output is
// deterministic: Parse(Render(b)) is b, and Render(Parse(Render(b))) == Render(b).
func Render(b *Board) string {
	var sb strings.Builder

	fm := frontmatter{Kanban: Version, ID: b.ID, Title: b.Title, Columns: b.Columns}
	var fb strings.Builder
	enc := yaml.NewEncoder(&fb)
	enc.SetIndent(2)
	_ = enc.Encode(fm)
	_ = enc.Close()

	sb.WriteString("---\n")
	sb.WriteString(fb.String())
	sb.WriteString("---\n\n")
	sb.WriteString("# " + b.Title + "\n")

	cards := make(map[string][]Card, len(b.Columns))
	for _, c := range b.Cards {
		cards[c.Column] = append(cards[c.Column], c)
	}

	for _, col := range b.Columns {
		sb.WriteString("\n## " + col + "\n\n")
		sb.WriteString("| id | title | lane | priority | owner | tags | updated |\n")
		sb.WriteString("| --- | --- | --- | --- | --- | --- | --- |\n")
		for _, c := range cards[col] {
			pri := ""
			if c.Priority != nil {
				pri = strconv.Itoa(*c.Priority)
			}
			sb.WriteString("| " + strings.Join([]string{
				escapeCell(c.ID),
				escapeCell(c.Title),
				escapeCell(c.Lane),
				pri,
				escapeCell(c.Owner),
				escapeCell(strings.Join(c.Tags, ", ")),
				c.Updated,
			}, " | ") + " |\n")
		}
	}
	return sb.String()
}
