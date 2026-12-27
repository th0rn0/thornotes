// Package journal defines the journal/v1 schema: one markdown file per journal
// under the reserved _journals directory of a user's notes root.
//
// The file is the single source of truth for a journal's name and its dated
// entries. This package is pure: Parse, Render, validation and the schema
// document handed to MCP clients. Storage lives in internal/notes.
package journal

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const (
	// Version is the schema generation written into every journal file.
	Version = "v1"
	// DirName is the reserved directory, one level below a user's notes root,
	// that holds journal files.
	DirName = "_journals"
)

var (
	idRE   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	dateRE = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// Entry is one dated journal entry.
type Entry struct {
	Date    string `json:"date"`    // YYYY-MM-DD
	Content string `json:"content"` // markdown body
}

// Journal is a parsed journal file. Entries are sorted newest first.
type Journal struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Entries []Entry `json:"entries"`
}

// frontmatter is the YAML block at the top of a journal file.
type frontmatter struct {
	Journal string `yaml:"journal"`
	ID      string `yaml:"id"`
	Name    string `yaml:"name"`
}

// ValidJournalID reports whether id may name a journal file.
func ValidJournalID(id string) bool { return idRE.MatchString(id) }

// ValidDate reports whether s is a YYYY-MM-DD date.
func ValidDate(s string) bool {
	if !dateRE.MatchString(s) {
		return false
	}
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

// IDFromName derives a journal id from its display name.
func IDFromName(name string) string {
	var b strings.Builder
	lastDash := true
	for _, r := range strings.ToLower(name) {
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
		return "journal"
	}
	return id
}

// FindEntry returns the index of the entry for date, or -1.
func (j *Journal) FindEntry(date string) int {
	for i := range j.Entries {
		if j.Entries[i].Date == date {
			return i
		}
	}
	return -1
}

// SortEntries orders entries newest first.
func (j *Journal) SortEntries() {
	sort.SliceStable(j.Entries, func(a, b int) bool { return j.Entries[a].Date > j.Entries[b].Date })
}

// Parse decodes a journal/v1 file. Errors carry the 1-based line number.
func Parse(content string) (*Journal, error) {
	content = strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(content, "\n")

	if len(lines) == 0 || strings.TrimRight(lines[0], " \t") != "---" {
		return nil, fmt.Errorf("line 1: a journal file must start with a --- frontmatter block")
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
	j := &Journal{ID: fm.ID, Name: fm.Name, Entries: []Entry{}}
	if fm.Journal != Version {
		return nil, fmt.Errorf("line 2: journal schema must be %q, found %q", Version, fm.Journal)
	}
	if !ValidJournalID(j.ID) {
		return nil, fmt.Errorf("line 2: invalid journal id %q", j.ID)
	}
	if strings.TrimSpace(j.Name) == "" {
		return nil, fmt.Errorf("line 2: journal name is required")
	}

	var cur *Entry
	var body []string
	seen := map[string]int{}
	flush := func() {
		if cur != nil {
			cur.Content = strings.TrimSpace(strings.Join(body, "\n"))
		}
	}
	for i := end + 1; i < len(lines); i++ {
		line := lines[i]
		lineNo := i + 1
		if strings.HasPrefix(line, "## ") {
			flush()
			date := strings.TrimSpace(strings.TrimPrefix(line, "## "))
			if !ValidDate(date) {
				return nil, fmt.Errorf("line %d: entry heading must be a YYYY-MM-DD date, found %q", lineNo, date)
			}
			if first, dup := seen[date]; dup {
				return nil, fmt.Errorf("line %d: duplicate entry date %s (first seen on line %d)", lineNo, date, first)
			}
			seen[date] = lineNo
			j.Entries = append(j.Entries, Entry{Date: date})
			cur = &j.Entries[len(j.Entries)-1]
			body = body[:0]
			continue
		}
		if cur == nil {
			if strings.TrimSpace(line) == "" || strings.HasPrefix(line, "# ") {
				continue
			}
			return nil, fmt.Errorf("line %d: unexpected text before the first ## YYYY-MM-DD entry heading", lineNo)
		}
		body = append(body, line)
	}
	flush()
	j.SortEntries()
	return j, nil
}

// Render writes a journal in the canonical journal/v1 layout. Deterministic:
// Parse(Render(j)) is j (entries newest first) and Render is idempotent.
func Render(j *Journal) string {
	var sb strings.Builder
	var fb strings.Builder
	enc := yaml.NewEncoder(&fb)
	enc.SetIndent(2)
	_ = enc.Encode(frontmatter{Journal: Version, ID: j.ID, Name: j.Name})
	_ = enc.Close()

	sb.WriteString("---\n")
	sb.WriteString(fb.String())
	sb.WriteString("---\n\n")
	sb.WriteString("# " + j.Name + "\n")

	entries := append([]Entry(nil), j.Entries...)
	sort.SliceStable(entries, func(a, b int) bool { return entries[a].Date > entries[b].Date })
	for _, e := range entries {
		sb.WriteString("\n## " + e.Date + "\n")
		if c := strings.TrimSpace(e.Content); c != "" {
			sb.WriteString("\n" + c + "\n")
		}
	}
	return sb.String()
}

// SchemaText is the journal/v1 contract as prose, served in the MCP initialize
// instructions and as the journal://schema resource.
func SchemaText() string {
	return `# Thornotes journals — schema journal/v1

A journal is ONE markdown file: ` + DirName + `/<journal-id>.md in the user's notes root. ` + DirName + `
is a reserved, protected directory: journal files are NOT notes — they are not in the folder
tree, not searchable with the note tools and have no note id. Use the journal tools below.

## File format

---
journal: v1
id: main
name: Main
---

# Main

## 2026-12-27

Today's entry markdown.

## 2026-12-26

An earlier entry.

- Frontmatter: ` + "`journal: v1`" + `, ` + "`id`" + ` ([a-z0-9][a-z0-9-]{0,63}), ` + "`name`" + `.
- Entries are ` + "`## YYYY-MM-DD`" + ` sections; the markdown under a heading (until the next ` + "`## `" + `
  heading) is that day's entry. Entries are stored newest first.
- A malformed date heading or a duplicate date fails to parse with the line number.

## Tools

- ` + "`journal_schema`" + ` — this document as JSON.
- ` + "`list_journals`" + ` — every journal: id, name, entry count.
- ` + "`get_journal`" + ` — one journal with all its entries (journal id).
- ` + "`create_journal`" + ` — create a journal (name; optional id).
- ` + "`write_journal_entry`" + ` — write (replace) one day's entry (journal, date, content).
- write tools require a readwrite API token.
`
}

// Schema returns the machine-readable journal/v1 contract.
func Schema() map[string]any {
	return map[string]any{
		"version":   Version,
		"directory": DirName,
		"file":      DirName + "/<journal-id>.md",
		"entry":     "## YYYY-MM-DD section; markdown until the next ## heading; newest first",
		"tools":     []string{"journal_schema", "list_journals", "get_journal", "create_journal", "write_journal_entry"},
		"example":   "---\njournal: v1\nid: main\nname: Main\n---\n\n# Main\n\n## 2026-12-27\n\nToday's entry.\n",
	}
}
