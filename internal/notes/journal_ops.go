package notes

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/th0rn0/thornotes/internal/apperror"
	"github.com/th0rn0/thornotes/internal/journal"
)

// JournalSummary is one row of ListJournals.
type JournalSummary struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Entries int    `json:"entries"`
}

// JournalEntry is one day's entry as the API and the MCP tools return it.
type JournalEntry struct {
	JournalID   string `json:"journal_id"`
	JournalName string `json:"journal_name"`
	Date        string `json:"date"`
	Content     string `json:"content"`
}

// journalPath returns the notes-root-relative path of one journal file.
func (s *Service) journalPath(userUUID, journalID string) (string, error) {
	if !journal.ValidJournalID(journalID) {
		return "", apperror.BadRequest(fmt.Sprintf("invalid journal id %q (want [a-z0-9][a-z0-9-]{0,63})", journalID))
	}
	return userUUID + "/" + journal.DirName + "/" + journalID + ".md", nil
}

// readJournal loads and parses one journal file.
func (s *Service) readJournal(userUUID, journalID string) (*journal.Journal, string, error) {
	rel, err := s.journalPath(userUUID, journalID)
	if err != nil {
		return nil, "", err
	}
	content, err := s.fs.Read(rel)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, "", apperror.NotFound("journal " + journalID + " not found")
		}
		return nil, "", err
	}
	j, err := journal.Parse(content)
	if err != nil {
		return nil, "", fmt.Errorf("journal %s: %w", journalID, err)
	}
	if j.ID != journalID {
		return nil, "", fmt.Errorf("journal %s: file declares id %q", journalID, j.ID)
	}
	return j, rel, nil
}

// ListJournals returns every journal in the user's _journals directory. A file
// that does not parse is logged and skipped rather than breaking the list.
func (s *Service) ListJournals(ctx context.Context, userID int64, userUUID string) ([]JournalSummary, error) {
	out := []JournalSummary{}
	dirRel := userUUID + "/" + journal.DirName
	dir, err := s.fs.root.Open(dirRel)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return out, nil
		}
		return nil, fmt.Errorf("open %s: %w", dirRel, err)
	}
	defer dir.Close()
	entries, err := dir.ReadDir(-1)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", dirRel, err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || strings.HasPrefix(name, ".") || !strings.HasSuffix(name, ".md") {
			continue
		}
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		id := strings.TrimSuffix(name, ".md")
		j, _, err := s.readJournal(userUUID, id)
		if err != nil {
			log.Warn().Err(err).Str("user_id", fmt.Sprint(userID)).Str("journal", id).Msg("journal: skipping unreadable journal file")
			continue
		}
		out = append(out, JournalSummary{ID: j.ID, Name: j.Name, Entries: len(j.Entries)})
	}
	return out, nil
}

// GetJournal returns one journal with all its entries.
func (s *Service) GetJournal(ctx context.Context, userID int64, userUUID, journalID string) (*journal.Journal, error) {
	j, _, err := s.readJournal(userUUID, journalID)
	return j, err
}

// CreateJournal writes a new journal file (exclusive: an existing id conflicts).
func (s *Service) CreateJournal(ctx context.Context, userID int64, userUUID, name string) (*JournalSummary, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, apperror.BadRequest("journal name is required")
	}
	id := journal.IDFromName(name)
	j := &journal.Journal{ID: id, Name: name, Entries: []journal.Entry{}}
	rel, err := s.journalPath(userUUID, id)
	if err != nil {
		return nil, err
	}

	s.journalMu.Lock()
	defer s.journalMu.Unlock()
	if err := s.fs.WriteExclusive(rel, journal.Render(j)); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return nil, apperror.Conflict("journal " + id + " already exists")
		}
		return nil, err
	}
	return &JournalSummary{ID: id, Name: name, Entries: 0}, nil
}

// DeleteJournal removes the journal file.
func (s *Service) DeleteJournal(ctx context.Context, userID int64, userUUID, journalID string) error {
	rel, err := s.journalPath(userUUID, journalID)
	if err != nil {
		return err
	}
	s.journalMu.Lock()
	defer s.journalMu.Unlock()
	if _, err := s.fs.Stat(rel); err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return apperror.NotFound("journal " + journalID + " not found")
		}
		return err
	}
	return s.fs.Delete(rel)
}

// TodayEntry returns today's entry for a journal, creating the dated section
// (empty) if it does not exist yet. loc decides which calendar day is "today".
func (s *Service) TodayEntry(ctx context.Context, userID int64, userUUID, journalID string, loc *time.Location) (*JournalEntry, error) {
	date := time.Now().In(loc).Format("2006-01-02")

	s.journalMu.Lock()
	defer s.journalMu.Unlock()

	j, rel, err := s.readJournal(userUUID, journalID)
	if err != nil {
		return nil, err
	}
	if i := j.FindEntry(date); i >= 0 {
		return &JournalEntry{JournalID: j.ID, JournalName: j.Name, Date: date, Content: j.Entries[i].Content}, nil
	}
	j.Entries = append(j.Entries, journal.Entry{Date: date, Content: ""})
	j.SortEntries()
	if err := s.fs.Write(rel, journal.Render(j)); err != nil {
		return nil, err
	}
	return &JournalEntry{JournalID: j.ID, JournalName: j.Name, Date: date, Content: ""}, nil
}

// SetJournalEntry writes (replaces) one day's entry. date is YYYY-MM-DD.
func (s *Service) SetJournalEntry(ctx context.Context, userID int64, userUUID, journalID, date, content string) (*JournalEntry, error) {
	if !journal.ValidDate(date) {
		return nil, apperror.BadRequest(fmt.Sprintf("invalid entry date %q (want YYYY-MM-DD)", date))
	}

	s.journalMu.Lock()
	defer s.journalMu.Unlock()

	j, rel, err := s.readJournal(userUUID, journalID)
	if err != nil {
		return nil, err
	}
	if i := j.FindEntry(date); i >= 0 {
		j.Entries[i].Content = content
	} else {
		j.Entries = append(j.Entries, journal.Entry{Date: date, Content: content})
		j.SortEntries()
	}
	if err := s.fs.Write(rel, journal.Render(j)); err != nil {
		return nil, err
	}
	return &JournalEntry{JournalID: j.ID, JournalName: j.Name, Date: date, Content: content}, nil
}
