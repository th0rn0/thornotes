package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/th0rn0/thornotes/internal/kanban"
	"github.com/th0rn0/thornotes/internal/notes"
)

// EventNotifier is the one method the kanban handler needs from the SSE hub.
type EventNotifier interface {
	Notify(userID int64, event string)
}

// KanbanHandler serves the kanban board API: /api/v1/kanban/...
//
// Boards are markdown files under the reserved _kanban directory (see
// internal/kanban for the schema). Every write notifies the SSE hub with
// "kanban_changed" so open board views re-fetch in real time.
type KanbanHandler struct {
	svc *notes.Service
	hub EventNotifier
}

func NewKanbanHandler(svc *notes.Service, hub EventNotifier) *KanbanHandler {
	return &KanbanHandler{svc: svc, hub: hub}
}

func (h *KanbanHandler) notify(userID int64) {
	if h.hub != nil {
		h.hub.Notify(userID, "kanban_changed")
	}
}

// Schema returns the kanban/v1 schema document.
func (h *KanbanHandler) Schema(c *gin.Context) {
	writeJSON(c, http.StatusOK, kanban.Schema())
}

// List returns every board with its columns and card count.
func (h *KanbanHandler) List(c *gin.Context) {
	user := ginUser(c)
	boards, err := h.svc.ListBoards(c.Request.Context(), user.ID, user.UUID)
	if err != nil {
		writeError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, boards)
}

// Get returns one board with its columns and cards.
func (h *KanbanHandler) Get(c *gin.Context) {
	user := ginUser(c)
	b, err := h.svc.GetBoard(c.Request.Context(), user.ID, user.UUID, c.Param("id"))
	if err != nil {
		writeError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, b)
}

type createBoardRequest struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Columns []string `json:"columns"`
}

// Create creates a board file.
func (h *KanbanHandler) Create(c *gin.Context) {
	user := ginUser(c)
	var req createBoardRequest
	if err := readJSON(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	b, err := h.svc.CreateBoard(c.Request.Context(), user.ID, user.UUID, notes.CreateBoardInput{
		ID:      req.ID,
		Title:   req.Title,
		Columns: req.Columns,
	})
	if err != nil {
		writeError(c, err)
		return
	}
	h.notify(user.ID)
	writeJSON(c, http.StatusCreated, b)
}

type addCardRequest struct {
	Title    string   `json:"title"`
	Column   string   `json:"column"`
	Lane     string   `json:"lane"`
	Priority *int     `json:"priority"`
	Owner    string   `json:"owner"`
	Tags     []string `json:"tags"`
}

// AddCard adds a ticket to one column of a board.
func (h *KanbanHandler) AddCard(c *gin.Context) {
	user := ginUser(c)
	var req addCardRequest
	if err := readJSON(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	_, card, err := h.svc.AddCard(c.Request.Context(), user.ID, user.UUID, c.Param("id"), notes.AddCardInput{
		Title:    req.Title,
		Column:   req.Column,
		Lane:     req.Lane,
		Priority: req.Priority,
		Owner:    req.Owner,
		Tags:     req.Tags,
	})
	if err != nil {
		writeError(c, err)
		return
	}
	h.notify(user.ID)
	writeJSON(c, http.StatusCreated, card)
}

type updateCardRequest struct {
	Title         *string   `json:"title"`
	Column        *string   `json:"column"`
	Position      *int      `json:"position"`
	Lane          *string   `json:"lane"`
	Owner         *string   `json:"owner"`
	Priority      *int      `json:"priority"`
	ClearPriority bool      `json:"clear_priority"`
	Tags          *[]string `json:"tags"`
}

// UpdateCard moves and/or edits one card (PATCH).
func (h *KanbanHandler) UpdateCard(c *gin.Context) {
	user := ginUser(c)
	var req updateCardRequest
	if err := readJSON(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	_, card, err := h.svc.UpdateCard(c.Request.Context(), user.ID, user.UUID, c.Param("id"), c.Param("card"), notes.CardPatch{
		Title:         req.Title,
		Column:        req.Column,
		Position:      req.Position,
		Lane:          req.Lane,
		Owner:         req.Owner,
		Priority:      req.Priority,
		ClearPriority: req.ClearPriority,
		Tags:          req.Tags,
	})
	if err != nil {
		writeError(c, err)
		return
	}
	h.notify(user.ID)
	writeJSON(c, http.StatusOK, card)
}
