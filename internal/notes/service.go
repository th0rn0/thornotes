package notes

import (
	"context"
	"crypto/sha256"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/rs/zerolog/log"

	"github.com/th0rn0/thornotes/internal/apperror"
	"github.com/th0rn0/thornotes/internal/journal"
	"github.com/th0rn0/thornotes/internal/kanban"
	"github.com/th0rn0/thornotes/internal/model"
	"github.com/th0rn0/thornotes/internal/repository"
)

// noteLockStripes bounds memory for per-note serialisation. A note's ID is
// mapped to one of N mutexes; same ID always lands on the same mutex, different
// IDs may collide but the contention is bounded and harmless.
const noteLockStripes = 64

// maxTitleLen bounds a note's title. A title is a label, an indexed column and
// a [[wikilink]] target, and it is also written into the file's "# H1", so the
// create and rename paths must agree on what fits: a title the heading reader
// would truncate could never survive the round trip through the file.
const maxTitleLen = 500

// Default reconcile deletion guard. The circuit breaker is a second net behind
// the mount precondition: a partial wipe (half a tree unmounted, a bad rsync)
// shows up as a burst of deletions rather than an empty root, and the pass must
// stop before applying it. The floor keeps ordinary small edits reconciling.
const (
	DefaultReconcileMaxDeleteRatio = 0.25
	DefaultReconcileMinDeleteTrips = 3
)

// Service coordinates note and folder operations across the FileStore and repositories.
type Service struct {
	notes        repository.NoteRepository
	folders      repository.FolderRepository
	search       repository.SearchRepository
	links        repository.LinkRepository
	folderShares repository.FolderShareRepository
	fs           *FileStore
	noteLocks    [noteLockStripes]sync.Mutex

	// reconcileMaxDeleteRatio / reconcileMinDeleteTrips configure the
	// deletion circuit breaker (see guardReconcileDeletions).
	reconcileMaxDeleteRatio float64
	reconcileMinDeleteTrips int

	// healthMu guards lastReconcile, the readiness signal for the notes root.
	healthMu      sync.RWMutex
	lastReconcile *ReconcileHealth

	// reconciling is set while a *startup* reconcile pass is in flight: the
	// listener is open before that pass finishes, so index-derived requests are
	// refused until it is clear. See readiness.go. Zero value = ready.
	reconciling atomic.Bool

	// tree serialises path-changing mutations per user: subtree operations take
	// the exclusive side, single-note path writes the shared side.
	tree treeLocks

	// kanbanMu serialises every write to a board file. Boards live outside the
	// note tree (no rows, no per-note lock), and a mutation is a read → edit →
	// whole-file rewrite, so one lock over the operation is what keeps two
	// concurrent card moves from dropping one of them.
	kanbanMu sync.Mutex

	// journalMu does the same for journal files (read → edit → rewrite).
	journalMu sync.Mutex
}

// SetReconcileDeleteGuard overrides the deletion circuit breaker. A ratio >= 1
// effectively disables it, which is how an operator deliberately reconciles a
// large intentional deletion. minDeletes is an absolute floor so that deleting
// one of three notes does not trip the breaker.
func (s *Service) SetReconcileDeleteGuard(ratio float64, minDeletes int) {
	if ratio < 0 {
		ratio = 0
	}
	if minDeletes < 0 {
		minDeletes = 0
	}
	s.reconcileMaxDeleteRatio = ratio
	s.reconcileMinDeleteTrips = minDeletes
}

// NewService wires the notes service. The journals repository parameter is kept
// for call-site compatibility and is no longer read: since journal/v1 journals
// are markdown files under _journals/, stored through the FileStore.
func NewService(
	notes repository.NoteRepository,
	folders repository.FolderRepository,
	search repository.SearchRepository,
	journals repository.JournalRepository,
	links repository.LinkRepository,
	folderShares repository.FolderShareRepository,
	fs *FileStore,
) *Service {
	_ = journals
	return &Service{
		notes:        notes,
		folders:      folders,
		search:       search,
		links:        links,
		folderShares: folderShares,
		fs:           fs,

		reconcileMaxDeleteRatio: DefaultReconcileMaxDeleteRatio,
		reconcileMinDeleteTrips: DefaultReconcileMinDeleteTrips,
	}
}

// lockNote returns the striped mutex for noteID. Callers must Lock/Unlock.
// Held across the (file write + DB write) pair so concurrent saves and the
// disk watcher cannot interleave on the same note.
func (s *Service) lockNote(noteID int64) *sync.Mutex {
	if noteID < 0 {
		noteID = -noteID
	}
	return &s.noteLocks[noteID%noteLockStripes]
}

// reservedPrefix marks the on-disk namespace the store owns. Entries starting
// with "." are never walked by the reconciler (they are treated as unknown, so
// nothing is deleted for them) and the store parks its own files there, so a
// user-created dot-prefixed name would be invisible in the UI while its row
// exists — which is data loss, not escalation. Reject it at the API boundary.
const reservedPrefix = ".thornotes-"

// validateEntryName rejects a name that would land in the reserved namespace or
// create a malformed path component.
//
// This is the second half of the dot-namespace fix and it must not ship before
// the first: reconcile now treats dot-directories as unknown rather than absent,
// so an account that already has a ".office" folder keeps its rows instead of
// losing them the moment this rejection goes live.
func validateEntryName(kind, name string) error {
	if len(name) == 0 || len(name) > 255 {
		return apperror.BadRequest(kind + " must be 1–255 characters")
	}
	if strings.HasPrefix(name, reservedPrefix) {
		return apperror.BadRequest(kind + " must not use the reserved prefix " + reservedPrefix)
	}
	if strings.HasPrefix(name, ".") {
		return apperror.BadRequest(kind + " must not start with \".\" — dot-prefixed names are reserved for internal use")
	}
	if isReservedKanbanName(name) {
		return apperror.BadRequest(kind + " must not be named " + kanban.DirName + " — that directory is reserved for kanban boards")
	}
	if isReservedJournalName(name) {
		return apperror.BadRequest(kind + " must not be named " + journal.DirName + " — that directory is reserved for journals")
	}
	if strings.ContainsAny(name, "/\\\x00") || name == ".." {
		return apperror.BadRequest(kind + " must not contain path separators")
	}
	return nil
}

// isReservedKanbanName reports whether name is the reserved kanban directory
// (or the note filename that would collide with it), case-insensitively.
// Note titles are checked with the same predicate: a note titled "_kanban"
// is refused even though its slug would not collide, so the reserved name
// never appears as a vault entry.
func isReservedKanbanName(name string) bool {
	n := strings.TrimSpace(name)
	return strings.EqualFold(n, kanban.DirName) || strings.EqualFold(n, kanban.DirName+".md")
}

// isReservedJournalName reports whether name is the reserved journals directory.
func isReservedJournalName(name string) bool {
	n := strings.TrimSpace(name)
	return strings.EqualFold(n, journal.DirName) || strings.EqualFold(n, journal.DirName+".md")
}

// HashContent returns the SHA-256 hex digest of content.
func HashContent(content string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
}

// Reconcile performs a full bidirectional sync between disk and DB for a
// single user. The on-disk note tree is the source of truth: notes/folders
// that exist on disk but not in the DB are inserted, DB rows whose files
// have disappeared are deleted (after a repair attempt that handles the
// folder-rename cascade-failure case), and content drift is hash-compared
// in the disk-wins direction.
//
// This runs at startup, and is also the implementation behind the polling
// disk watcher. Callers pass a fully populated *model.User so that the
// reconciler can scope its filesystem walk to the user's UUID directory.
// See reconcile.go for the algorithm.
func (s *Service) Reconcile(ctx context.Context, user *model.User) (int, error) {
	if user == nil {
		return 0, fmt.Errorf("reconcile: user is nil")
	}
	log.Info().Int64("user_id", user.ID).Msg("reconcile: starting")
	result, err := s.reconcileUserFromDisk(ctx, user)
	s.recordReconcile(err, result.SkippedNonRegular)
	if err != nil {
		return 0, err
	}
	if result.total() > 0 {
		log.Info().
			Int64("user_id", user.ID).
			Int("notes_created", result.NotesCreated).
			Int("notes_deleted", result.NotesDeleted).
			Int("notes_updated", result.NotesUpdated).
			Int("notes_retitled", result.NotesRetitled).
			Int("links_rewritten", result.LinksRewritten).
			Int("links_skipped", result.LinksSkipped).
			Int("notes_repaired", result.NotesPathRepaired).
			Int("folders_created", result.FoldersCreated).
			Int("folders_deleted", result.FoldersDeleted).
			Int("folders_repaired", result.FoldersRepaired).
			Int("skipped_non_regular", result.SkippedNonRegular).
			Msg("reconcile: changes applied")
	}
	log.Info().Int64("user_id", user.ID).Int("total_changes", result.total()).Msg("reconcile: complete")
	return result.total(), nil
}

// notesDiskPath returns the relative disk path for a note.
// e.g. "{userUUID}/Work/my-note.md"
func notesDiskPath(userUUID string, folderDiskPath, slug string) string {
	if folderDiskPath == "" {
		return filepath.Join(userUUID, slug+".md")
	}
	return filepath.Join(folderDiskPath, slug+".md")
}

// folderDiskPath returns the relative disk path for a folder.
func folderDiskPath(userUUID string, parentDiskPath, name string) string {
	if parentDiskPath == "" {
		return filepath.Join(userUUID, name)
	}
	return filepath.Join(parentDiskPath, name)
}

// slugify converts a title to a safe filename slug.
func slugify(title string) string {
	slug := ""
	for _, r := range title {
		switch {
		case r >= 'a' && r <= 'z':
			slug += string(r)
		case r >= 'A' && r <= 'Z':
			slug += string(r + 32) // toLower
		case r >= '0' && r <= '9':
			slug += string(r)
		case r == ' ' || r == '-' || r == '_':
			if len(slug) > 0 && slug[len(slug)-1] != '-' {
				slug += "-"
			}
		}
	}
	// Trim trailing dash.
	for len(slug) > 0 && slug[len(slug)-1] == '-' {
		slug = slug[:len(slug)-1]
	}
	if slug == "" {
		slug = "untitled"
	}
	if len(slug) > 100 {
		slug = slug[:100]
	}
	return slug
}

// FileStore returns the underlying FileStore. Used by tests and startup code
// to enable optional features like git history.
func (s *Service) FileStore() *FileStore {
	return s.fs
}

// Folders returns the FolderRepository. Used by the MCP handler to walk
// folder ancestor chains when resolving per-token permissions.
func (s *Service) Folders() repository.FolderRepository {
	return s.folders
}

// ptrEq reports whether two *int64 pointers point to equal values (or are both nil).
func ptrEq(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

// FolderTree returns the folder tree for a user.
func (s *Service) FolderTree(ctx context.Context, userID int64) ([]*model.FolderTreeItem, error) {
	return s.folders.Tree(ctx, userID)
}
