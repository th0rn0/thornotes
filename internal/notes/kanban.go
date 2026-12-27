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
	"github.com/th0rn0/thornotes/internal/kanban"
)

// KanbanBoardSummary is one row of ListBoards: the board's metadata and card count.
type KanbanBoardSummary struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Columns []string `json:"columns"`
	Cards   int      `json:"cards"`
}

// CreateBoardInput is the request to create a board.
type CreateBoardInput struct {
	ID      string
	Title   string
	Columns []string
}

// AddCardInput is the request to add a ticket to a board.
type AddCardInput struct {
	Title    string
	Column   string
	Lane     string
	Priority *int
	Owner    string
	Tags     []string
}

// CardPatch is a partial update of one card. Nil fields are left unchanged;
// ClearPriority is how a priority is removed (nil Priority means "do not touch").
type CardPatch struct {
	Title         *string
	Column        *string
	Position      *int
	Lane          *string
	Owner         *string
	Priority      *int
	ClearPriority bool
	Tags          *[]string
}

// kanbanBoardPath returns the notes-root-relative path of one board file.
func (s *Service) kanbanBoardPath(userUUID, boardID string) (string, error) {
	if !kanban.ValidBoardID(boardID) {
		return "", apperror.BadRequest(fmt.Sprintf("invalid board id %q (want [a-z0-9][a-z0-9-]{0,63})", boardID))
	}
	return userUUID + "/" + kanban.DirName + "/" + boardID + ".md", nil
}

// readBoard loads and parses one board file. Callers must hold s.kanbanMu for
// a write; readers do not.
func (s *Service) readBoard(userUUID, boardID string) (*kanban.Board, string, error) {
	rel, err := s.kanbanBoardPath(userUUID, boardID)
	if err != nil {
		return nil, "", err
	}
	content, err := s.fs.Read(rel)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, "", apperror.NotFound("board " + boardID + " not found")
		}
		return nil, "", err
	}
	b, err := kanban.Parse(content)
	if err != nil {
		return nil, "", fmt.Errorf("board %s: %w", boardID, err)
	}
	if b.ID != boardID {
		return nil, "", fmt.Errorf("board %s: file declares id %q", boardID, b.ID)
	}
	return b, rel, nil
}

// ListBoards returns every board in the user's _kanban directory. A file that
// does not parse is logged and skipped rather than breaking the list.
func (s *Service) ListBoards(ctx context.Context, userID int64, userUUID string) ([]KanbanBoardSummary, error) {
	out := []KanbanBoardSummary{}
	dirRel := userUUID + "/" + kanban.DirName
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
		b, _, err := s.readBoard(userUUID, id)
		if err != nil {
			log.Warn().Err(err).Str("user_id", fmt.Sprint(userID)).Str("board", id).Msg("kanban: skipping unreadable board file")
			continue
		}
		out = append(out, KanbanBoardSummary{ID: b.ID, Title: b.Title, Columns: b.Columns, Cards: len(b.Cards)})
	}
	return out, nil
}

// GetBoard returns one board with all its cards.
func (s *Service) GetBoard(ctx context.Context, userID int64, userUUID, boardID string) (*kanban.Board, error) {
	b, _, err := s.readBoard(userUUID, boardID)
	return b, err
}

// CreateBoard writes a new board file. It is exclusive: an existing board with
// the same id is a conflict.
func (s *Service) CreateBoard(ctx context.Context, userID int64, userUUID string, in CreateBoardInput) (*kanban.Board, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return nil, apperror.BadRequest("board title is required")
	}
	id := strings.TrimSpace(in.ID)
	if id == "" {
		id = kanban.BoardIDFromTitle(title)
	}
	if !kanban.ValidBoardID(id) {
		return nil, apperror.BadRequest(fmt.Sprintf("invalid board id %q (want [a-z0-9][a-z0-9-]{0,63})", id))
	}
	cols := in.Columns
	if len(cols) == 0 {
		cols = append([]string(nil), kanban.DefaultColumns...)
	}
	b := &kanban.Board{ID: id, Title: title, Columns: cols, Cards: []kanban.Card{}}
	if err := kanban.ValidateBoard(b); err != nil {
		return nil, apperror.BadRequest(err.Error())
	}
	rel, err := s.kanbanBoardPath(userUUID, id)
	if err != nil {
		return nil, err
	}

	s.kanbanMu.Lock()
	defer s.kanbanMu.Unlock()
	if err := s.fs.WriteExclusive(rel, kanban.Render(b)); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return nil, apperror.Conflict("board " + id + " already exists")
		}
		return nil, err
	}
	return b, nil
}

// AddCard appends a ticket to a column and rewrites the board file.
func (s *Service) AddCard(ctx context.Context, userID int64, userUUID, boardID string, in AddCardInput) (*kanban.Board, *kanban.Card, error) {
	s.kanbanMu.Lock()
	defer s.kanbanMu.Unlock()

	b, rel, err := s.readBoard(userUUID, boardID)
	if err != nil {
		return nil, nil, err
	}
	col := strings.TrimSpace(in.Column)
	if col == "" {
		col = b.Columns[0]
	}
	if !boardHasColumn(b, col) {
		return nil, nil, apperror.BadRequest(fmt.Sprintf("unknown column %q (board has: %s)", col, strings.Join(b.Columns, ", ")))
	}
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return nil, nil, apperror.BadRequest("card title is required")
	}
	card := kanban.Card{
		ID:       newUniqueCardID(b),
		Column:   col,
		Title:    title,
		Lane:     strings.TrimSpace(in.Lane),
		Priority: in.Priority,
		Owner:    strings.TrimSpace(in.Owner),
		Tags:     cleanTags(in.Tags),
		Updated:  kanban.Timestamp(time.Now()),
	}
	if err := kanban.ValidateCard(&card); err != nil {
		return nil, nil, apperror.BadRequest(err.Error())
	}
	b.Cards = append(b.Cards, card)
	if err := kanban.ValidateBoard(b); err != nil {
		return nil, nil, apperror.BadRequest(err.Error())
	}
	if err := s.fs.Write(rel, kanban.Render(b)); err != nil {
		return nil, nil, err
	}
	return b, &card, nil
}

// UpdateCard edits one card: move it to another column and/or position, and
// change any of its text fields. The board file is rewritten in full.
func (s *Service) UpdateCard(ctx context.Context, userID int64, userUUID, boardID, cardID string, p CardPatch) (*kanban.Board, *kanban.Card, error) {
	s.kanbanMu.Lock()
	defer s.kanbanMu.Unlock()

	b, rel, err := s.readBoard(userUUID, boardID)
	if err != nil {
		return nil, nil, err
	}
	idx := b.FindCard(cardID)
	if idx < 0 {
		return nil, nil, apperror.NotFound("card " + cardID + " not found on board " + boardID)
	}
	card := b.Cards[idx]
	oldCol := card.Column
	oldPos := 0
	for _, c := range b.ColumnCards(oldCol) {
		if c.ID == cardID {
			break
		}
		oldPos++
	}

	if p.Title != nil {
		card.Title = strings.TrimSpace(*p.Title)
	}
	if p.Lane != nil {
		card.Lane = strings.TrimSpace(*p.Lane)
	}
	if p.Owner != nil {
		card.Owner = strings.TrimSpace(*p.Owner)
	}
	if p.Tags != nil {
		card.Tags = cleanTags(*p.Tags)
	}
	if p.ClearPriority {
		card.Priority = nil
	} else if p.Priority != nil {
		card.Priority = p.Priority
	}
	targetCol := oldCol
	if p.Column != nil {
		targetCol = strings.TrimSpace(*p.Column)
	}
	if !boardHasColumn(b, targetCol) {
		return nil, nil, apperror.BadRequest(fmt.Sprintf("unknown column %q (board has: %s)", targetCol, strings.Join(b.Columns, ", ")))
	}
	card.Column = targetCol
	card.Updated = kanban.Timestamp(time.Now())
	if err := kanban.ValidateCard(&card); err != nil {
		return nil, nil, apperror.BadRequest(err.Error())
	}

	// Rebuild the card list column by column, moving the edited card to its
	// destination position. The default position keeps the card where it was
	// within its column, or appends it when it changes column.
	grouped := make(map[string][]kanban.Card, len(b.Columns))
	for _, c := range b.Cards {
		if c.ID == cardID {
			continue
		}
		grouped[c.Column] = append(grouped[c.Column], c)
	}
	dest := grouped[targetCol]
	insertAt := oldPos
	if targetCol != oldCol {
		insertAt = len(dest)
	}
	if p.Position != nil {
		insertAt = *p.Position
	}
	if insertAt < 0 {
		insertAt = 0
	}
	if insertAt > len(dest) {
		insertAt = len(dest)
	}
	dest = append(dest, kanban.Card{})
	copy(dest[insertAt+1:], dest[insertAt:])
	dest[insertAt] = card
	grouped[targetCol] = dest

	rebuilt := make([]kanban.Card, 0, len(b.Cards))
	for _, col := range b.Columns {
		for _, c := range grouped[col] {
			c.Column = col
			rebuilt = append(rebuilt, c)
		}
	}
	b.Cards = rebuilt
	if err := kanban.ValidateBoard(b); err != nil {
		return nil, nil, apperror.BadRequest(err.Error())
	}
	if err := s.fs.Write(rel, kanban.Render(b)); err != nil {
		return nil, nil, err
	}
	return b, &card, nil
}

func boardHasColumn(b *kanban.Board, column string) bool {
	for _, c := range b.Columns {
		if c == column {
			return true
		}
	}
	return false
}

func cleanTags(tags []string) []string {
	var out []string
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

func newUniqueCardID(b *kanban.Board) string {
	for i := 0; i < 20; i++ {
		if id := kanban.NewCardID(); b.FindCard(id) < 0 {
			return id
		}
	}
	return kanban.NewCardID()
}
