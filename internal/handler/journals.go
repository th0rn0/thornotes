package handler

import (
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/th0rn0/thornotes/internal/notes"
)

// JournalsHandler serves the journal API. A journal is a markdown file under
// the reserved _journals directory (schema journal/v1); it is not a note.
type JournalsHandler struct {
	svc *notes.Service
}

func NewJournalsHandler(svc *notes.Service) *JournalsHandler {
	return &JournalsHandler{svc: svc}
}

type createJournalRequest struct {
	Name string `json:"name"`
}

// List returns every journal: id, name, entries.
func (h *JournalsHandler) List(c *gin.Context) {
	user := ginUser(c)
	journals, err := h.svc.ListJournals(c.Request.Context(), user.ID, user.UUID)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, journals)
}

// Create creates a journal file from a name.
func (h *JournalsHandler) Create(c *gin.Context) {
	user := ginUser(c)
	var req createJournalRequest
	if err := readJSON(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	j, err := h.svc.CreateJournal(c.Request.Context(), user.ID, user.UUID, req.Name)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusCreated, j)
}

// Delete removes a journal file.
func (h *JournalsHandler) Delete(c *gin.Context) {
	user := ginUser(c)
	if err := h.svc.DeleteJournal(c.Request.Context(), user.ID, user.UUID, c.Param("id")); err != nil {
		writeError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// Today returns today's entry, creating the dated section if it does not exist.
func (h *JournalsHandler) Today(c *gin.Context) {
	user := ginUser(c)
	loc := time.UTC
	if tz := c.Query("tz"); tz != "" {
		parsed, err := time.LoadLocation(tz)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("unrecognised timezone %q — use an IANA timezone name, e.g. \"America/New_York\", \"Europe/London\", or \"Asia/Tokyo\"", tz)})
			return
		}
		loc = parsed
	}
	entry, err := h.svc.TodayEntry(c.Request.Context(), user.ID, user.UUID, c.Param("id"), loc)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, entry)
}

type putEntryRequest struct {
	Content string `json:"content"`
}

// PutEntry writes (replaces) one day's entry: PUT /api/v1/journals/:id/entries/:date.
func (h *JournalsHandler) PutEntry(c *gin.Context) {
	user := ginUser(c)
	var req putEntryRequest
	if err := readJSON(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	entry, err := h.svc.SetJournalEntry(c.Request.Context(), user.ID, user.UUID, c.Param("id"), c.Param("date"), req.Content)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, entry)
}
