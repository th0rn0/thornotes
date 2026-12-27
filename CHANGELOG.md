# Changelog

All notable changes to thornotes are documented here.

## Unreleased

- **Journals are now files under a protected `_journals/` directory, hidden from the tree (schema journal/v1).** A journal is one markdown file at `notes/<user-id>/_journals/<journal-id>.md`: YAML frontmatter `journal: v1`, `id`, `name`; body = `# <name>` then one `## YYYY-MM-DD` section per day's entry, newest first. Journals are **not notes**: the reserved directory is skipped by reconcile (recorded as unknown, never deleted), never appears in the folder tree or search, and creating a folder or note named `_journals` is refused at the API boundary. The DB `journals` table and the old `Journals/<name>/<year>/.../DD - Weekday.md` note layout are retired (the `journals` repository is no longer read). **API:** `GET /api/v1/journals` (list: `{id, name, entries}`), `POST /api/v1/journals` (`{name}` → id is the slug), `DELETE /api/v1/journals/:id` (deletes the file), `GET /api/v1/journals/:id/today?tz=` (returns today's entry section, creating it), `PUT /api/v1/journals/:id/entries/:date` (`{content}`). Journal ids are strings now. **MCP:** the journal/v1 schema is sent in `initialize` instructions and served as `journal://schema`; new tools `journal_schema`, `list_journals`, `get_journal`, `create_journal`, `write_journal_entry` (writes refused for read-only tokens). **UI:** the Journal Today button opens the day's entry in the editor in journal-entry mode (title/tags locked, path shows `_journals/<id>.md`); autosave PUTs the entry instead of PATCHing a note. Docs: [docs/how-to.md](docs/how-to.md#journals).

- **Kanban boards are now files under a protected `_kanban/` directory, with the schema baked into the MCP server and add/move on the board view.** A board is one markdown file at `notes/<user-id>/_kanban/<board-id>.md` (`internal/kanban`, schema **kanban/v1**): YAML frontmatter declares `kanban: v1`, `id`, `title` and ordered `columns`; the body has one `## <column>` section per column holding a GFM card table (`id | title | lane | priority | owner | tags | updated`). Columns default to `todo, ready, running, in-review, blocked, done, archived`; card ids are server-assigned `k_` + 8 hex and stable across moves; `|` in a cell is escaped `\|`; row order is card order; parse → render → parse is byte-identical and a schema violation fails with the line number. `_kanban` is reserved: reconcile skips it (unknown, like dot-dirs), it never appears in the folder tree or search, board files are not note rows, and creating a folder or note named `_kanban` is refused at the API boundary. **MCP:** the kanban/v1 schema is sent in the `initialize` response as `instructions`, served as the `kanban://schema` resource, returned by the `kanban_schema` tool, and the new tools are `list_boards`, `get_board`, `create_board`, `add_card`, `move_card` (writes refused for read-only tokens). **HTTP + UI:** `GET /api/v1/kanban/{schema,boards,boards/:id}`, `POST /api/v1/kanban/boards`, `POST …/boards/:id/cards`, `PATCH …/boards/:id/cards/:card` (CSRF-protected); every write notifies `kanban_changed` on the SSE stream and the board view re-fetches on it. The board view renders the board files (columns from the file, lanes from the cards' `lane` field, sorted, "No lane" last), adds a ticket inline per column (`+`), and moves one by drag-and-drop or a per-card column dropdown. The tag-derived board view (`status-*` / `project-*` notes) is retired. No database migration. Documented in [docs/how-to.md](docs/how-to.md#board-view).
- **Kanban boards are now files under a protected `_kanban/` directory, with the schema baked into the MCP server and add/move on the board view.** A board is one markdown file at `notes/<user-id>/_kanban/<board-id>.md` (`internal/kanban`, schema **kanban/v1**): YAML frontmatter declares `kanban: v1`, `id`, `title` and ordered `columns`; the body has one `## <column>` section per column holding a GFM card table (`id | title | lane | priority | owner | tags | updated`). Columns default to `todo, ready, running, in-review, blocked, done, archived`; card ids are server-assigned `k_` + 8 hex and stable across moves; `|` in a cell is escaped `\|`; row order is card order; parse → render → parse is byte-identical and a schema violation fails with the line number. `_kanban` is reserved: reconcile skips it (unknown, like dot-dirs), it never appears in the folder tree or search, board files are not note rows, and creating a folder or note named `_kanban` is refused at the API boundary. **MCP:** the kanban/v1 schema is sent in the `initialize` response as `instructions`, served as the `kanban://schema` resource, returned by the `kanban_schema` tool, and the new tools are `list_boards`, `get_board`, `create_board`, `add_card`, `move_card` (writes refused for read-only tokens). **HTTP + UI:** `GET /api/v1/kanban/{schema,boards,boards/:id}`, `POST /api/v1/kanban/boards`, `POST …/boards/:id/cards`, `PATCH …/boards/:id/cards/:card` (CSRF-protected); every write notifies `kanban_changed` on the SSE stream and the board view re-fetches on it. The board view renders the board files (columns from the file, lanes from the cards' `lane` field, sorted, "No lane" last), adds a ticket inline per column (`+`), and moves one by drag-and-drop or a per-card column dropdown. The tag-derived board view (`status-*` / `project-*` notes) is retired. Board and card titles are single-line — a newline in a board title is refused (`board title must be a single line`), because the title is also the `# <title>` heading. No database migration. Documented in [docs/how-to.md](docs/how-to.md#board-view).

- **Board view lanes start collapsed.** Each project swimlane now renders as a single clickable header button showing the project name and card count (for example `Thornotes · 7`, with an optional per-status breakdown). Click a header to expand that lane's status columns in place; click again to collapse. Any number of lanes can be open at once, and the expansion state is persisted to `localStorage` under the `boardOpenLanes` key, so it survives a page reload and leaving and returning to the Board view. First visit (no stored state) is all-collapsed, which keeps the board readable once there are more than two or three projects. The header is a real `<button type="button">` with `aria-expanded` and `aria-controls`, so it is keyboard-reachable (Tab, Enter/Space) and screen-reader friendly. No backend change, no API change, no schema change — pure view over the same `/api/v1/notes/all` payload.

- **An expired share link is final: `PATCH /api/v1/notes/:id/share` refuses it with `409`.** A deadline that anybody can silently undo is not a deadline, and the deadline could be undone in two ways, both of them authenticated and both of them a revival: `{"expires_at": "<future>"}` moved a dead link's deadline forward, and `{"clear_expiry": true}` removed it — the stronger of the two, since `NULL` means "never expires" and made the dead link immortal. Both now answer `409 Conflict` with `{"error":"this share link has expired; share the note again to create a new link"}`, and neither writes: the deadline stays where it was and the URL stays `404`. **The way back is a fresh share**, which rotates the token, so the old URL is dead for good — a recipient's `404` has to be information they can trust, and a token that leaked while live and expired must not be quietly brought back. A **live** link is unaffected: extending or clearing its deadline still succeeds and still keeps the same token, which is why the route exists at all (rotating the token to extend a deadline would revoke every copy in circulation). The guard is a predicate on the `UPDATE` itself (both engines), not a read before it, so a request cannot win a race against the deadline it is editing; revoking a token clears the deadline in the same statement, which is also what lets a re-share of an expired note succeed. The panel and the editor keep their client-side check, and a `409` now surfaces the server's own message instead of a generic failure. `internal/notes/share_lifecycle_test.go` used to assert the opposite — "a new deadline revives the same URL" — which is why the behaviour survived a security review; that test now asserts the refusal. No schema change, no migration. Documented in [docs/how-to.md](docs/how-to.md#expiry-and-finding-the-links-you-have-handed-out).
- **A folder link can carry a deadline, and an expired one is final.** `POST /api/v1/folders/:id/share` takes the same optional `expires_at` (RFC3339) the note-share route does, and `PATCH /api/v1/folders/:id/share` sets, changes or clears it **without rotating the token** — extending a link that is already in circulation must not revoke it. Clearing is `{"clear_expiry":true}` and drops only the deadline; the field is not `clear`, which **revokes** on the POST route next door, and this route refuses that word. A deadline in the past is refused with `400` on both routes, because a link that is dead on arrival answers `404` everywhere with nothing saying why. An expired folder link answers exactly what an unknown token answers — same status, same empty body, same `Cache-Control: no-store` and `X-Robots-Tag: noindex` — asserted as whole serialised responses on the listing and on a note read rather than as a status code, and the rule is one function for both tables (`ShareLinkExpired`), not a second predicate for the second surface. **Expiry is final**: `PATCH` on an expired folder link answers `409` for both shapes, because moving a dead deadline forward republishes a burned link and nulling it makes the link immortal; the way back is a fresh share, which rotates the token and leaves the old URL dead. (The note-share route takes the same rule, so the two surfaces cannot disagree.) `last_viewed_at` is stamped under the same ten-minute bound as a note share, off the request path, and reset when the token rotates — a view belongs to the link it came through. **No schema change**: `012`/`009` already carry `folder_shares.expires_at`, and no existing link gains a deadline.
- **One list of every link you have handed out, folder links included.** `GET /api/v1/shares` answered note shares only, so a folder link was **unlistable and unrevocable** unless its owner remembered which folder they had shared — and a folder link is **recursive**, so a forgotten one left a whole subtree exposed with no way to find it, let alone close it. The endpoint now returns both kinds in one list: every row carries a `kind` of `"note"` or `"folder"`, a note row carries `note_id` (and the `folder_id` of the folder the note lives in, exactly as before), a folder row carries `folder_id` and a `null` `note_id`, and `title` is the note's title or the folder's name. `token_prefix`, `expires_at` and `last_viewed_at` mean what they meant, and the token is still reduced to its first eight characters plus `…` on both kinds — the endpoint lists capabilities, it never exports them. The order is part of the answer rather than an accident of two queries: newest first (a folder row's `updated_at` is its share row's `created_at`, because a folder share has nothing to be updated), ties broken by kind and then by id, so two identical calls return the same sequence — a list that reshuffles between refreshes is a UI bug waiting to happen. A **revoked** link is absent, because revoking deletes the row; a link that has **expired** stays listed with its deadline, which is the note half's existing rule (its test says the dead deadline "must still be visible, or it cannot be revoked") and is now the folder half's too, so the two kinds answer the same question the same way. Revocation itself has not moved: `POST /api/v1/folders/:id/share` with `{"clear":true}` and `POST /api/v1/notes/:id/share` with `{"clear":true}` still delete the token, and there is no bulk revoke. The shared-links panel in the app now renders folder rows (marked `folder`, with the folder's name and prefix) and its **Revoke** button routes by kind: a folder row revokes through the folder route, and its confirmation says that everything in the folder and its subfolders stops resolving, because that is what a folder link is. `docs/how-to.md` gains a "Sharing a Folder" section covering the confirmation's promise, the panel, and the two ways to revoke; the docs already promised folders in this list before the code had them, and this is the release that makes that sentence true.

- **The shared test-schema harness migrates the schema it is testing (731 follow-up).** `internal/dbtest` joined the advisory-lock queue but never ran migrations — every other MySQL-touching package migrates in its own `TestMain`, so on a clean server `dbtest`'s tests were the first thing to open `thornotes_test` and their first `INSERT` failed with `Table 'thornotes_test.users' doesn't exist` (build #414, against the branch that introduced the file). It passed locally only because an earlier run of another package had already migrated that database. `openTestDB` now calls `db.OpenMySQL` once per process, before any test writes, which runs the application's own migrations behind the same lock this package already holds at `TestMain` — so the schema arrives exactly as the application builds it, and no other suite can be midway through a migration while it does.

- **A folder can be shared as one link, and the link shows the folder as it is now.** `POST /api/v1/folders/:id/share` issues (or, on a second call, **rotates**) a bearer token for one folder and `{"clear":true}` revokes it by deleting the row, so a revoked link and a folder that was never shared are the same state; `GET /f/<token>` serves one level of that folder as read-only HTML with subfolders as links down (recursive — sharing `work` shares everything under it), 200 entries per section with a keyset cursor, and `GET /f/<token>/n/<path>` reads one note inside it. **The view is live, not a snapshot**: a note added to the shared folder after the link was created appears on it (and a note removed from the folder disappears), which is asserted in a test that names the behaviour so nobody later "fixes" it into a copy of the vault. The anonymous surface answers exactly one `404` with an empty body for every failure — unknown token, revoked link, expired link, crafted path, a folder outside the tree, and an internal error — because anything else would confirm that a token was real once; it carries `Cache-Control: no-store` and `X-Robots-Tag: noindex` on the `200` *and* the `404`; it renders no database id, no link into the authenticated app and no folder name above the shared root; and the token never reaches the access log (the log records `/f/t_1a2b3c4d` and keeps the deep path, so a note read is still traceable to its link). A share cannot be created for a folder the caller does not own: that answers `404` with the same body as a folder that does not exist, and nothing is written. Expiry was **not** part of that slice (the column existed, nothing wrote it) and arrived with the folder deadline support above; no zip download is offered on the anonymous surface, and a note inside a shared folder cannot be excluded from it — each for a stated reason in the code and the ticket.
  **Upgrade note:** this release carries a schema migration (`012` on SQLite, `009` on MySQL) that adds a `folder_shares` table. It is additive — no existing row is rewritten, every note share already handed out keeps resolving (proven by a test that upgrades a populated database at the previous version on both engines) — but production takes the image through watchtower **unattended**, and the app **refuses to start** against a schema newer than the build, so **rolling back means restoring the database copy taken before the upgrade (a volume swap), not running a down migration**. Pin the database image tag so you keep an undo you can actually execute.

- **Share links can expire, and the links you have handed out are now listable.** `POST /api/v1/notes/:id/share` takes an optional `expires_at` (RFC3339); `PATCH /api/v1/notes/:id/share` sets, changes or clears that deadline **without rotating the token**, because re-sharing to extend a deadline would revoke every copy already in circulation; and `GET /api/v1/shares` lists the caller's own links with the token reduced to its first eight characters and `…`, which is what makes bulk revocation possible at all. **No expiry stays the default** — `NULL` means a link never expires, no existing link gains a deadline, and nothing in the upgrade can retro-expire one. An expired link answers exactly what a nonexistent token answers: same status, same empty body, same headers, asserted in the tests as whole serialised responses rather than as status codes, so a dead link cannot be told apart from a wrong one. Views are recorded in `last_viewed_at`, bounded to **at most one write per link per ten minutes** — a share link is read-heavy and unauthenticated, so a write per request would let anyone holding a URL grow the database; six writes an hour is enough to answer "is this link still in use?" — and the write happens off the request path, after the note has been served. That stamp belongs to the link, not the note: **sharing again resets it**, so a URL created seconds ago is not reported as already read (and its first real view is not suppressed by the previous link's stamp). The PATCH field is **`clear_expiry`**, not `clear`: on `POST /notes/:id/share` the word `clear` **revokes** the token, and on the PATCH it removes the deadline — expiry is not revocation, and the two must not be one keystroke apart under the same name. A deadline's UTC offset is normalised at the service boundary, so `2026-11-19T05:48:54+05:00` is stored as the same instant and reads back identically on both engines (on SQLite, the default driver, a non-UTC offset used to be stored in a form that could not be scanned back — every read of the note and of this list answered `500`, and the link answered `404` for ever).
  **Upgrade note:** this release carries a schema migration (`011` on SQLite, `008` on MySQL) that adds two nullable columns to `notes`. It is additive — no row is rewritten, no link is revoked, and it is safe on a populated database (proven by a test that upgrades a database at the previous version holding real shares) — but it is the first migration to reach a live MariaDB **unattended** through `:latest`, and **the app will not downgrade itself**: an older image refuses to start against the newer schema with `schema version N is newer than this build supports`. The rollback is therefore *restore the pre-migration database copy*, which is a volume swap rather than a query — so **pin the database image tag** instead of tracking `:latest` on the db container.

- **`/healthz` reports which build is running.** The response gains a `build.version` field carrying the commit the binary was built from — CI already stamped it as `main.Version`, but nothing over HTTP exposed it, so answering "did the deploy land?" meant comparing front-end asset digests. That digest hashes the assets, not the commit: three consecutive releases that touch no JavaScript serve byte-identical digests and cannot be told apart. An unstamped build reports `dev`, an empty stamp reports `unknown`, and the field never affects the status code.

### Added
- **A read-only report of the links that no longer resolve.** `GET /api/v1/links/broken` lists every `[[link]]` in the caller's vault that names nothing, with the note it sits in, the target, anchor and display text exactly as written, whether the target is *contested* (two notes claim it, so the resolver refuses to pick one) rather than merely missing, and — as a hint for a human — the note whose title is nearest (a small edit distance, a title/prefix relationship, or a shared run of leading words, e.g. `Topic 01 Draft` → `Topic 01 Final`). It reads notes and folders only: it does not touch `note_links`, writes nothing, repairs nothing, and answers the same on a vault whose index has never been built. The response carries `repair_requires`, because the tempting reading of a dangling link is "guess and fix" and the reason that is refused belongs next to the list: a real repair needs a **title history** — what each note used to be called. `note_links` stores `sha256(NormalizeKey(target))`, a hash rather than a name, and a converged title overwrote the old one, so the old names cannot be recovered from the index; the notes tree keeps history only where the instance was started with `-enable-git-history`, which is per-instance and cannot be assumed. Without it, the links have to be repaired by a person reading them — a guessed link is a silently wrong one.
- **Download a note or a folder as a zip.** `GET /api/v1/notes/:id/zip` returns a one-entry archive; `GET /api/v1/folders/:id/zip` returns the folder's subtree rooted at a directory named after the folder, so the archive re-imports as that folder instead of as a bag of files. Entries are sorted by archive path and each note entry's modified time is its `updated_at`, so exporting the same tree twice produces the same entries in the same order. Entry names are sanitised to `[A-Za-z0-9 ._-]` (a title containing `/` stays one entry) with `-2`/`-3` suffixes on collision. Notes stream from disk one file at a time — no temp file, no whole-vault buffer. A note or folder that is not the caller's and one that does not exist both answer `404` with the same body. If a note row has outlived its file, the entry is omitted and `_export-report.txt` in the archive lists it, so a short archive is never silent.

### Changed
- **The journal section sits directly under the sidebar's top buttons, above the search box.** It used to render below search, so with journals enabled the controls a writer reaches for first were pushed a row down. The markup order in `app.html` is now toolbar → journal section → search → tree, and `sidebar-toolbar-layout.test.js` asserts that order so a later sidebar reshuffle cannot move it back. No behaviour change to the journal controls themselves.
- **The note view is a four-way switcher in the titlebar — Edit, Split, Preview, Reading — instead of three buttons buried in the markdown toolbar.** Preview, Split and the block-level preview-edit existed but sat between Bold and Table, which is where a view mode is found by accident or not at all; the toolbar loses them and the titlebar gains a segmented control that shows which view is on. **Reading** is new: the rendered note at a 74-character measure with the toolbar hidden, for the case the preview pane was being used for anyway — reading. The choice is one preference, written to `defaultNoteView` and applied when a note opens: a new note still opens in the editor (a rendered empty note has nothing to read), and a stored value that is not one of the four falls back to the editor rather than leaving the pane in a state nothing can explain. The settings dropdown gains Split and Reading so it and the switcher cannot disagree. **Preview-edit lost its button** — it was not one of the four, and its block-level editing is reachable only through the removed toggle, so it is currently unreachable from the UI; that is stated rather than hidden, and it can come back as a fifth segment if it is wanted. No schema change, no API change.
- **`/healthz` says whether the instance is still indexing, and answers 503 while it is.** The startup reconcile rewrites the whole index, so until it finishes there is nothing correct to answer a note request with — but `/healthz` reported `{"status":"ok"}` with a 200 the entire time, so a load balancer put a booting instance into rotation mid-repair. The response gains a `startup.phase` field (`reconciling` or `ready`), `status` is now one of `ok`, `reconciling` or `error`, and a reconciling instance answers `503`. A failing check outranks the phase, so a volume that cannot be read reports `error` rather than `reconciling`: the first needs a human, the second needs a moment. The `schema`, `build` and `checks` blocks are unchanged and still present during the window. Behaviour change for a healthcheck or proxy that reads any non-200 as "down": it will now hold a booting instance out of rotation until the pass finishes, which is the intent — a consumer with `depends_on: {condition: service_healthy}` waits for it too, by design. Size the container start period for a **rebuild** (an empty or mismatched index: ~8.8s for 2,000 notes), not for the restart an ordinary deploy pays: a restart over a database that already matches the disk is ready in 0.16s, about 55× cheaper.
- **Search now has one written contract and both backends implement it** (ticket 452, H-02; `internal/searchtext`). Text terms are AND — two words return only notes containing both — and tags are AND and case-insensitive on both backends, so `tag=Home` finds a note tagged `home` (before this change no backend matched across case). Results are ordered by relevance, then title, then id. This changes what a query returns: `q=boiler kitchen` used to return both notes on SQLite and neither on MySQL; it now returns neither everywhere.
- **Tag matching is case-insensitive.** `#Home` and `#home` find the same notes on both backends: the SQLite comparison uses `COLLATE NOCASE` and the MySQL one `COLLATE utf8mb4_general_ci` rather than the column's implicit collation, so the behaviour does not depend on a server default. Storage is unchanged — a vault can still hold both spellings as separate tags; search simply does not distinguish them. `%` and `_` remain ordinary characters.
- Startup now refuses databases whose schema version is newer than the running build supports; the recovery path is documented in [docs/operations.md](docs/operations.md).
- `GET /api/v1/folders/:id/notes` answers `404 Not Found` for a folder the caller does not own. It previously answered `200` with an empty list, which confirmed that the folder id existed and let any account enumerate other accounts' folder ids one integer at a time. A folder owned by another user and a folder that has been deleted are now indistinguishable — same status, same `{"error":"not found"}` body as the note routes. Behaviour change for any client that read the old empty `200` as "this folder is empty"; the SPA only requests folder ids from its own tree, and two of its three call sites already tolerate an error.
- `POST /api/v1/notes/:id/share` answers `404 Not Found` when the note does not belong to the caller (it previously answered `200` with a share token that had not been written, so a failed share was indistinguishable from a successful one). Behaviour change for any tooling that treated the old `200` as success.

### Fixed
- **The board and a note no longer show in a split view; closing the board returns the note you had open.** `#editor-pane` stacks four sibling panes — empty state, folder view, board, note editor — in a column flex container, and the old `toggleBoardView` re-showed the empty state on close while leaving the editor container at `display: flex` from `openNote`: the pane split in half with "Select or create a note" above the note. Opening a note while the board was open did the reverse, leaving the board active on top of the editor. There is now one visible pane at a time: `main-pane.js` resolves which pane should show (board while open, else the note, else the folder view, else the empty state) and returns every other pane's display state, and `applyMainPane` is the only code that writes it. Closing the board restores the pane that was underneath it — the open note, else the folder view, else the empty state — and opening a note (from the sidebar or from a board card) replaces the board instead of stacking under it. `main-pane.test.js` pins both the resolution rules and the structural rule that no other code writes the four pane displays; no schema change, no API change.
- **The sidebar toolbar's five actions no longer crush or clip.** `+ Note`, `+ Folder`, `↑ Import`, `Board` and `Links` sat in one flex row with `flex: 1` each, so a 220px sidebar gave every button about 40px: `+ Folder` and `↑ Import` wrapped their labels onto two lines and the row overflowed, clipping the last button at the sidebar edge. The toolbar is now a three-column grid, each button the same width, labels held to one line, and the leftover two buttons form a second row instead of stretching. Mobile keeps its 40px touch targets. A new test reads the stylesheet back and fails if the toolbar returns to one flex row or a label is allowed to wrap, so the crush cannot come back unnoticed.
- **A share view is counted in the request, not by a goroutine nothing can join.** `recordView` and `recordFolderView` stamped `last_viewed_at` from a detached goroutine, on the reasoning that a reader should not wait for telemetry. The cost was a goroutine that outlives the request: it wrote after the database was closed (logged as `record folder share view: sql: database is closed`) and it read the global zerolog logger at whatever later moment it happened to run — which the race detector caught in `TestFolderShare_TokenNeverReachesTheAccessLog`, where the test swaps that logger to read the access log back, failing `internal/handler` on `main` in builds #439 and #440. The stamp is now written in the request goroutine, after the body, with cancellation detached and a two-second deadline: `ShareViewDue` already bounds it to at most one write per link per ten minutes, so a flood of views on one link still costs a comparison per request and no write at all, and a slow database costs one slow page rather than an unjoinable goroutine. Nothing waits for a view to be counted before the body is sent.
- **A default-parallel `go test ./...` against MySQL cannot quietly pass by racing any more, and the documented local command can reach a green run again.** `internal/repository`, `internal/repository/mysql`, `internal/notes` and `internal/db` all migrate, seed and empty the same `thornotes_test` schema, and `go test ./...` runs packages in parallel processes — so one package's truncation can delete the rows another is midway through asserting on, which presents as a search failure (`TestSearchAccents_MySQL`, `TestSearchContract_MySQL/single_term`, `TestN7_TitleRepair/mysql/search_finds…`) with a foreign-key error underneath it. The four packages already take a MariaDB advisory lock (`thornotes_test_db`) for the length of their run, and that lock is what makes a default-parallel run green; it is not new, and this change does not add it. What was missing was anything that fails when a package forgets it. Truncation is now one shared helper (`dbtest.TruncateAll`, one table list replacing the three copies that had drifted apart) that refuses to delete a row unless the calling process holds the lock, and `TestEveryMySQLPackageTakesTheLock` fails when a package touches the test DSN or `db.OpenMySQL` without taking it — so the next MySQL-touching package is caught in CI rather than on somebody's next local run. Verified by forcing what the lock prevents rather than waiting for luck: with one package's lock skipped, `TestSearchAccents_MySQL` fails with `Error 1452 … fk_notes_user` because the other package's truncation removed the user row; with the lock in place the same two packages at ten iterations each are green. **The trade:** the MySQL-touching packages still run one at a time — the database is serialised, the rest of the suite is not — and they have to: the test user holds `GRANT ALL` on `thornotes_test` and no `CREATE`, so a schema per package is refused with `ERROR 1044` on both the Compose database and CI's service container (measured, not assumed). There is no `-p 1` in CI or in `make test-with-db`: it would hide the lock instead of using it and leave the collision for anyone running the suite by hand. Separately, `make test-with-db` no longer passes `-timeout 120s`: the per-binary timeout also covers a package's wait for that lock, and at 120s the documented command panicked with `test timed out after 2m0s` on `internal/notes` alone (~153s without `-race` on a 4-core box), which reads as a product failure and was only the clock. CI's `test` step passes `-timeout 2400s` for the same reason, above the 1800s lock bound. That bound (it was 600s) had to grow once `internal/dbtest` joined the queue: with five packages serialising, the last to arrive waits for the sum of the rest, and under `-race` with coverage on a loaded 6-vCPU host `internal/notes` alone ran 916s — so `internal/repository` and `internal/repository/mysql` gave up with `could not acquire "thornotes_test_db" within 600s`, which is arithmetic rather than a broken test. A genuine hang still surfaces: the lock wait prints its refusal first, and the per-binary timeout sits above it.
- **Share links no longer land in the access log, and a shared page is never cached or indexed.** `/s/<token>` is a bearer capability — whoever holds the URL reads the note with no session — and the service was answering it with no `Cache-Control` and no `X-Robots-Tag`, so anything between the instance and the reader could keep a copy, and the access log wrote the token itself in plaintext on every view. The shared view now answers `Cache-Control: no-store` and `X-Robots-Tag: noindex` (on the 404 as well, so a cache cannot learn which tokens are live), and the access log records the share path with the token replaced by a short stable handle — `/s/t_1a2b3c4d` — which keeps a link traceable and countable in the log without the log becoming a list of working capabilities. What revokes a link is unchanged: unsharing, or sharing again (which rotates the token); moving or renaming a note still keeps the link working, and a share still shows the note as it is now. No schema change, no migration.
- **SQLite search now finds accented text the way MySQL does.** The dev and self-hosted SQLite backend indexed `notes_fts` with FTS5's `ascii` tokenizer, which case-folds ASCII only, so a note saying "café" was a different token from `CAFÉ` and a query for it returned nothing — while MariaDB's `utf8mb4_unicode_ci` collation found it. Migration `010` rebuilds the index with `porter unicode61`, which decomposes and strips the diacritics a query left off; `porter` stays chained on top, so stemming is unchanged. `CAFÉ` now finds "café", `naive` "naïve", `istanbul` "İstanbul", `uber` "über" on both backends. **Upgrading a SQLite instance rebuilds its whole search index inside the migration**, in one transaction at startup — the notes are unchanged and the existing rows are re-indexed from `notes`, but a large vault's first start after the upgrade is slower in the way the startup readiness gate already covers. One rule still divides the backends: `ß` → `ss`, so `STRASSE` finds "Straße" on MariaDB and not on SQLite; `unicode61` folds by decomposition and `ß` has none, and no FTS5 tokenizer offers that rule. MySQL instances are unaffected — migration `010` is SQLite-only.
- **A search containing "the", "who", "when" or any other ordinary filler word returns its notes again.** On MySQL, InnoDB's FULLTEXT index never stores a stopword, and boolean mode makes every term mandatory, so `q=the meeting`, `q=who owns` and `q=the quick brown fox` all returned **zero rows** however many notes contained the words — `+the +quick` matched nothing where `the quick` matched two notes. SQLite has no stopword list, so it answered the same queries with different rows, and `q=the` alone returned a dozen notes on SQLite and none on MySQL. Both repositories now drop InnoDB's stopwords from the query before it is built, in shared Go (`searchtext.WithoutStopwords`, list in `searchtext.Stopwords`): 18 of InnoDB's 36 default stopwords — `about are com for from how that the this und was what when where who will with www` — are long enough to reach the index and be refused by it. The match is on the term's token and case-insensitive, so `The`, `the` and `the,` all drop, while `theatre`, `without` and a hyphenated phrase like `the-quick` are kept. A query made only of stopwords now finds nothing on both engines rather than everything or one engine's set, and empty-term queries still answer empty rather than widening to the caller's whole vault. **Behaviour change, and the point of it:** a stopword no longer narrows a search, so `the meeting` returns the `meeting` set on both engines — SQLite previously returned only the notes saying both. Words below the index floor (`a`, `of`, `to`, `in`, …) are untouched and still go to the substring scan added for 619: `go` still finds `ago`, `a_b` is still a literal. A deployment that points `innodb_ft_server_stopword_table` at a stopword list of its own diverges again, because no client protocol reports that setting; that residual is stated in the code rather than guessed at. No schema change, no migration, no new dependency.
- **A title that moves takes the links that named it with it.** Link resolution matches on a note's title, so moving a title stopped the note being the target of every `[[old title]]` — the links were left in other people's notes pointing at a name that no longer existed, and the graph reported them as dangling. This is not hypothetical: the title convergence of note 467 moved **97 titles** on a replay of a real 471-note vault, and the same pass ran on the live instance. Both paths that move a title now rewrite the links that resolved to the note: `UpdateNoteMetadata` (the UI/MCP rename, which also renames the file and therefore changes the slug) and reconcile's convergence onto a file's `# H1`. Only the target changes — `[[old title#Heading]]` becomes `[[new title#Heading]]` and `[[old title|display text]]` becomes `[[new title|display text]]`, because the anchor and the display text are the author's words; matching uses the resolver's own `NormalizeKey`, so a link that resolved here is the only kind considered, and links inside fenced blocks and inline code are left alone (a `[[link]]` in a fence documents the syntax; that rule is shared with the extractor rather than re-derived). Rewrites go through the ordinary save path — the source note's own lock, the same content-hash compare, disk then DB with the file restored if the row refuses — so an edit in flight is never clobbered, and the pass runs one source note at a time after the renamed note's lock is released, so two renames that cross-link cannot deadlock. Three things are refused on purpose: an old title that named **more than one note** (that link was already ambiguous, and rewriting it would silently pick a winner), a new title that does not resolve back to the note from the linking note's folder (the rewrite would point somewhere else), and anything inside code. Every rewrite is logged with the note, the `from`/`to` titles and the number of links, counted in the reconcile result (`links_rewritten`, `links_skipped`) and therefore visible in the pass's totals; a pass that quietly edits other notes would be the same trust problem in the other direction. Rewriting a body changes its hash but no title, so the pass terminates — a second reconcile immediately afterwards makes zero changes, which the tests assert. The rejected alternative, an alias/redirect table keeping old titles resolvable, was not built: it would leave the vault with two names for one note for ever. Existing dangling links cannot be recovered from the database (see the new `/api/v1/links/broken` report), and nothing here guesses at them.
- **A delete or rename commit contains only the files that operation touched.** The notes tree is a git repository and the store commits after every write, delete and rename, but the delete and rename paths staged the *whole* working tree (`AddOptions{All: true}`, go-git's `git add -A`): a note the user happened to have open in an editor was committed along with the delete, so their unsaved edit went into history under a message that said `delete: …`, and the working tree came back clean — which hid the fact that their change was now someone else's commit. Staging is now path-scoped: a commit is built from the paths the operation changed, so an unrelated edit stays uncommitted and stays visible in `git status`. A path that is gone from the live tree is first expanded to the files it still has in the index, which is also what lets a **folder** delete and a folder rename record their removals at all — git has no index entry for a directory, so the old sweep was the only reason those removals ever reached history, and a folder delete therefore commits the files it removed and leaves a clean working tree. An operation that changes nothing still writes no commit, and `.gitignore` (which the store creates itself) is recorded once at init so a fresh repository does not start dirty with a file of our own making. Nothing on this path can lose a user's work: the index is only ever given specific entries and have specific entries removed — no `git checkout -- .`, no `git reset --hard`, no `git add -A`. Content the user had already staged by hand before the operation rides along, because a commit in git is the index rather than the diff; that limitation is stated rather than papered over. The owner lock the store takes at the notes root (`.thornotes-owner.lock`) joins the temp files and the trash directory in the generated `.gitignore`: the app creates it on every real instance, so leaving it unignored left the working tree permanently dirty — the exact state this ticket is about. For a repository that predates this change: the store never overwrites an existing `.gitignore`, so it keeps its own; and where the old sweep already committed the lock file, that copy stays tracked and unchanged — nothing here deletes an entry from a git index or rewrites anyone's history.
- **The documented Docker first run works on a fresh named volume.** The README quick start mounts a named volume at `/data`; Docker created that volume root-owned, the container runs as uid 65532, and SQLite exited with `unable to open database file` before writing anything — the first command a new self-hoster pasted was the first thing that crashed. The image now carries `/data/notes` owned by 65532 and declares `VOLUME /data`, so Docker seeds an empty named (or anonymous) volume from the image content at first mount, preserving that ownership — no root entrypoint, no runtime `chown`, no new dependency, and every main build exercises the seeding via the CI smoke step. Bind mounts and volumes that already hold data are deliberately left alone, exactly as before. **Upgrade note — this breaks a plain `--tmpfs /data`:** because `/data` now exists in the image, Docker mounts the tmpfs root-owned (`mode=755`) instead of its usual world-writable default, which uid 65532 cannot write — an operator who upgrades with their old `docker run --tmpfs /data` line unchanged gets the same `unable to open database file` crash on every start, and again under an automatic restart policy. If you run your data directory on a tmpfs, opt in explicitly: `--tmpfs /data:uid=65532,gid=65532,mode=700`.
- **The context endpoint stops reading at its cap, so its memory no longer follows the size of the vault.** `GET /api/v1/notes/context` lists notes newest-first until the 200,000-character cap, but it built that answer by loading every note's full body first: corpora of 500, 2,000 and 8,000 notes at ~2,000 characters each allocated 3.9, 12.5 and 47 MiB to produce the same 199 KB response. It now streams notes and clips each body to one character past the cap — all the fit decision needs — so the same three corpora allocate 1.44 MiB each. The response is byte-identical: same order, same blocks, same truncation point.
- **A large stale search backlog no longer holds the write connection for its whole length.** Search re-indexes every note whose `fts_synced_at` is NULL, and on SQLite that runs on the single write connection (`MaxOpenConns(1)`), one note at a time with its own autocommit — 3,000 notes held that connection for 23s and 8,000 for 128s, and every ordinary write queued behind it in the meantime. The re-sync now commits bounded batches (at most 100 notes, or ~5 ms of work, whichever comes first) so the connection returns to the pool between batches: the same 3,000-note backlog clears in ~2-3s and 8,000 in ~10s. Each batch is one transaction, so a note that fails leaves its whole batch stale for the next search rather than being half-stamped.
- **A request is no longer answered from a note index that is still being rebuilt at startup.** `cmd/thornotes` opened the listener in a goroutine before the synchronous startup reconcile ran, so for the length of that pass — 2.7s for a 401-note vault, 33s for 5,001 notes on SQLite, both rebuilds over an index that did not match the disk, where a restart with a matching database is 55× cheaper (0.16s for 2,000 notes) — HTTP answers came from an index that did not yet hold the notes on disk: `GET /api/v1/notes/all` returned 64 of 401 notes, `q=quokka` found nothing while the note stating it sat in the tree, and `/healthz` answered `{"status":"ok"}` with a 200 throughout. None of those is a slow answer; each is indistinguishable from a real deletion. The instance now carries a readiness window: `main` opens it before the port can serve a request, the router answers `503` with `Retry-After` for anything that reads or writes the note index until the pass ends, and the pass closes it on **every** exit path — the `--skip-reconciliation` flag, a failure to list users, and a user whose reconcile aborted included — so a failed pass cannot leave a live process permanently unready. Paths that need no index keep working while the window is open (`/healthz`, the app shell, static assets, `/api/v1/auth/*`, `/api/v1/csrf`), and the gate names the paths it lets through rather than the ones it blocks, so a route added later is covered by default. The listener is bound but not served before the pass, so an occupied port still fails at t=0 instead of half a minute in. The pass itself is unchanged: idempotent, per-user, and nothing in it gained a path that deletes a note.
- **An imported note is titled once, from its own heading.** `ImportMarkdown`/`ImportZip` titled a note from the filename and then wrote the body, so an imported file whose `# H1` disagreed with its name — the normal case for anything exported from another tool — started out disagreeing with its own file, and the first reconcile pass retitled it: `2026-11-10-retro.md` whose body says `# Sprint 19 retro` appeared under one title and changed under a pass a moment later. Import now derives the title the way disk discovery already does (`reconcile.go`, step 8): the heading the body states, with the filename as the fallback, so there is never a disagreement for the repair pass to converge and the import's first reconcile reports zero retitles. A file that states no heading still keeps its filename-derived title, and a heading longer than the 500-character title limit falls back to the filename rather than being truncated into a title nobody wrote. The filename still decides the slug and therefore the path, which is what the zip round trip depends on (ticket 615): only the title is read from the body, and deriving it never moves a file. No change to a rename writing the heading, to reconcile's convergence rule, or to the `WriteExclusive`/`O_EXCL` discipline that keeps a failed import from leaving a half-written note.
- **A note's title follows the heading its file states — and a rename now writes both.** Reconcile compared `content_hash` and nothing else, and the title was only ever derived when a file first appeared, so editing a note's `# H1` with an external editor — the product's "edit your files with anything" promise — converged the body and left the row's title behind for good. The sidebar kept the old label, `[[the new heading]]` did not resolve while `[[the old one]]` still did, and the indexed title kept answering searches for a heading the file no longer contained. A matched note whose file states an H1 now has its `title` and `title_key` converged onto that heading in the same pass that converges the content, and the write clears `fts_synced_at` so the index follows instead of answering with the old title; the link graph is rebuilt after the title repair, so inbound edges resolve to the new heading immediately. The repair is explicit about what it is not: a file that states *no* heading has no opinion and leaves the human title alone (otherwise every note created with a title and no body yet would be overwritten by its own filename), the file is never renamed or deleted (a note's slug is its identity, and the import flow deliberately names files after the archive rather than after their heading), and a pass over an unchanged vault writes nothing — title equality is the fast path, exactly as content-hash equality is. A converged title is reported rather than silent: it counts in the reconcile result, is logged with `from`/`to`, and wakes the SSE refresh like any other drift. The other half of the same rule is on the write path: `UpdateNoteMetadata` (the UI/MCP rename) now rewrites the body's `# H1` with the new title and commits it in the same statement as the row's title, slug, path and tags, under the same note lock, rolling both disk changes back if the row cannot be written. A rename is therefore written to both places the title exists, and the convergence above only ever fires for a heading edited outside the app. **Upgrade note:** on the first pass after upgrading, a note whose body states a heading different from its title is retitled once — visibly: each is logged with `from`/`to`, counted as `notes_retitled`, and refreshes open tabs. That is a one-time convergence to a state where the file and the row agree, and it is what the repair is for; the app's own seeded welcome note was one of them, and it now states its heading and its title identically so a fresh install retitles nothing.
- **A short word finds its notes.** On MySQL a search term shorter than `innodb_ft_min_token_size` (3 by default) matched nothing at all: the InnoDB FULLTEXT index does not hold a token that short, so `q=go`, `q=ip` and `q=v1` returned zero rows whatever the notes contained, while the same query on SQLite returned them. Zero results is indistinguishable from "no such note", which is why it survived. The repositories now define one minimum indexed term length — `repository.MinIndexedTerm`, 3, independent of the engine and of any server setting — and split each query at it: a term at or above it goes through the full-text index exactly as before, a term below it is matched by a `LIKE` scan of the caller's own notes (`user_id` always applied, `%`, `_` and the escape character itself escaped). Both halves are ANDed with the existing tag predicates; ordering, the 50-row limit and the snippet are unchanged. The short-term rule runs on SQLite too, deliberately: the point is that the two engines answer the same query the same way, and leaving SQLite on its index would have made the results disagree in the other direction. The cost is stated rather than hidden — a short term is a scan over one user's notes, two substring comparisons per row per short term — and the match is a substring one, so `go` also finds "ago", where a longer term matches a whole word. Stemming still differs between the backends: SQLite's porter tokenizer makes `meeting` find "meetings" and MySQL's FULLTEXT does not, so search is *not* identical on the two engines yet. That needs derived terms in a table, a backfill and a write-path contract of its own, and it is filed as a costed follow-up rather than claimed fixed here.
- **A word you deleted from a note stops being findable.** `notes_fts` was an external-content FTS5 table, and FTS5's `delete` command unindexes the *values it is handed*; the sync path only ever had the note's current title and content, so every edit added the new tokens and left the old text's tokens in the index for good — searching for a word you had edited away still returned the note. The index is now a contentless-delete FTS5 table (SQLite migration 009), whose rows are removed from the rowid alone, so a note's entry is replaced in one statement that needs nothing it does not have. A rename now marks the note stale for the index too: the title is indexed, and a rename previously left the old title's tokens searchable because nothing invalidated them. Deleting a note drops its index entry in the same transaction — an external-content table could not, since it needs the values of a row that is being deleted — which stops a deleted note's entry from counting towards the statistics `rank` is computed from for ever (only the join to `notes` hid it). The migration re-indexes the current notes, so tokens left behind before the upgrade go with it; it is a single transaction, and on a fresh database it is just the new table. MySQL needed no migration: InnoDB maintains its FULLTEXT index on UPDATE and DELETE, and the new lifecycle test proves that on both engines instead of assuming it.
- **A note tagged with two of the tags you filter on is findable again.** Both backends ANDed the tag predicates onto a single unnested row of the note's tags array, and one row can only hold one tag value, so `q=…&tag=home&tag=maintenance` returned nothing at all — including the note that carries both tags. Each tag is now its own correlated `EXISTS` over the note's tags array (SQLite `json_each`, MySQL `JSON_TABLE`), so the conjunction is satisfiable and `COUNT(DISTINCT …)` style row multiplication cannot hide a match.
- **The search snippet is computed once, in Go, and is identical on both backends.** MySQL returned `LEFT(content, 200)` — the opening of the note, unrelated to the query — while SQLite returned a real matching excerpt, so users of the production backend saw a snippet that did not contain what they searched for. Both now return a bounded excerpt (200 runes, 40 runes of lead, word-aligned, `…` where trimmed) centred on the first match with `<mark>…</mark>` around every occurrence, measured in runes so multi-byte text is never cut in half.
- **Relevance ordering on SQLite actually works.** `SyncNote` issued FTS5's `delete` command for notes that had never been indexed and ignored the error; that error leaves the index statistics unusable, so `rank`/`bm25()` returned NULL for every row and `ORDER BY rank` silently degenerated to insertion order — for the whole database, from the first search onwards. The delete is now gated on the note actually being in the index (and ticket 451, below, replaced the table with a contentless-delete one that needs no gate at all). Ties fall back to title, then id, on both backends.
- **Unsharing a note can no longer publish it.** The share handler discarded the error from decoding the request body, so an unpublish attempt whose payload it could not parse — `{"clear":"true"}`, `{"clear":1}`, or a body that is not JSON — fell through to the "generate a token" branch: the caller was told the note was unpublished and was handed a fresh, working public link. A body that does not decode is now `400 Bad Request`, and a refused request neither revokes nor rotates the note's existing token. A request with no body at all still means "share"; `{"clear":true}` still unpublishes; clearing an already-cleared note stays `200` with a `null` token.
- Both `SetShareToken` repository implementations now treat a failure to read `RowsAffected` as an error instead of inferring success, and the MySQL change-count/ownership tie-breaker is scoped to the clear branch, where "no rows changed" can legitimately mean "already unpublished". On the generate branch a freshly minted token cannot already be stored, so a zero change count there can only mean the note does not exist for that user.

## [1.5.14.0] - 2026-06-13

### Fixed
- **A stale session no longer loses edits silently.** When a notes tab is left open past the 7-day session TTL (or the session is ended server-side), every autosave `PATCH` returns `401`. Previously the front-end caught that `401` in `autoSave`'s generic error branch and only flipped the small "Saving…/Saved/Error" chip to "Error" — the user kept typing and nothing was ever saved. The `api()` helper now detects a `401` on any authenticated request and raises a persistent, non-dismissable top banner ("Your session has expired — recent edits have not been saved. Copy any unsaved text now, then reload to log back in.") with a Reload button. The editor content is deliberately left intact so the user can copy their work out before reloading. The detection is guarded on `currentUser`, so a failed login (also a `401`) does not trip the banner.
- **The autosave retry loop stops once the session is dead.** A new `sessionExpired` flag short-circuits `scheduleAutoSave()` and `autoSave()`, so the editor no longer fires a fresh doomed `PATCH` on every keystroke after the session expires. Covered by `web/static/js/session-expiry.test.js` (15 cases: expiry detection, idempotency, failed-login isolation, non-401 errors, and retry-loop suppression).

### Internal
- The two duplicated `setSaveStatus('saving') + clearTimeout + setTimeout` autosave-scheduling blocks (`onEditorChange` and the preview-edit `commitEdit`) are now a single `scheduleAutoSave()` helper.
- Service worker cache key bumped to `thornotes-v1.5.14.0` so the new `app.js` / `app.html` reach existing browsers on first open after the upgrade.

## [1.5.13.5] - 2026-05-15

### Security
- **`--allow-registration=false` is now airtight.** Previously the flag only stopped the service layer from creating users — the "Create account" link remained in the auth screen HTML, the register form stayed in the DOM, the JS unconditionally wired up its event handlers, and `POST /api/v1/auth/register` returned `403 Forbidden` (after parsing the request body and running validation). A closed instance now presents *no* register surface at all: the link starts hidden in the template, the SPA's `init()` removes both the link wrap and the entire register form element from the DOM when the new `GET /api/v1/auth/config` endpoint reports the instance as closed, and the route handler short-circuits with `404 Not Found` before any request parsing. The route gate and `/config` predicate share a single source of truth (`Service.RegistrationOpen`) so the UI affordance and the route behaviour can never disagree.
- **Bootstrap window removed.** The pre-existing "the first user can always register, even when the flag is off" carve-out has been deleted: an internet-exposed closed-empty instance previously advertised this loophole over the public `/config` endpoint, turning the bootstrap window into a drive-by admin-takeover target for the first scanner that found it. Operators bootstrap fresh instances by following the documented flow — start with `--allow-registration=true` (the default), register the admin, restart with `--allow-registration=false`.
- **`/auth/config` is no longer behind the auth rate-limiter.** The endpoint exposes a single config bool with no auth side effects, but the previous wiring shared the per-IP burst budget with `/login`. A noisy neighbour on a NAT / CGNAT / corp-proxy IP could exhaust the bucket via failed logins, after which every honest visitor on that IP would see `/config` 429 in `init()` and fall through to the fail-closed branch — the register form would silently disappear on an OPEN instance until the bucket refilled. The endpoint is now unmetered.

### Changed
- `POST /api/v1/auth/register` returns `404 Not Found` (was `403 Forbidden`) on a closed instance. Tooling that classifies 4xx auth spikes by status code may need to be retuned: a cached SPA on a freshly-closed instance will start emitting 404s on the register path.

### Internal
- Service worker cache key bumped from `thornotes-v1.5.3.0` (last changed in v1.5.3.0) to `thornotes-v1.5.13.5` so the new `app.js` and `app.html` actually reach existing browsers on first open after the upgrade; otherwise the cache-first fetch for `/static/js/app.js` would keep serving the pre-fix code that left the "Create account" link visible.

## [1.5.13.4] - 2026-05-14

### Security
- **API token scope-leakage hardened against effective post-update state.** `PUT /api/v1/account/tokens/:id/permissions` previously only rejected a write grant under read scope when both `scope` and `folder_permissions` arrived in the same request body. Two bypass shapes survived: (a) `{"scope":"read"}` alone left stale folder write grants intact under a now-read-scoped token, and (b) `{"folder_permissions":[{permission:"write"}]}` alone added write grants to an already read-scoped token. Both paths produced an internally inconsistent DB row that no current code consults at enforcement time — the MCP global write-tool gate at `internal/handler/mcp.go:556` checks `user.TokenScope` per request and blocks every write tool when `scope=="read"` regardless of folder grants — but would over-grant on any future code path that consulted only folder permissions. The handler now computes the effective post-update state from the union of (request body, currently stored token + perms) and returns `400 Bad Request` if any write folder grant would coexist with `scope=read`. The same `ListByUser` lookup that loads the current state doubles as the cross-user ownership probe so the subsequent unscoped `ListPermissions(tokenID)` cannot leak across users; an explicit `404 Not Found` is returned for non-owned token IDs. Inline comment documents the residual TOCTOU window (best-effort under concurrent writes from the same user) and points future maintainers at the authoritative MCP gate.
- **MCP scope-gate contract pinned by parametric tests.** `TestMCP_ReadOnlyToken_RejectsAllWriteTools` walks every name in the `writeTools` allowlist (9 tools) and asserts JSON-RPC error code `-32001` with `"read-only"` in the message; `TestMCP_ReadOnlyToken_AllowsReadTools` walks every read tool (7) and asserts the scope gate never fires for them. `require.Len` sentinels on both tables force the suite to fail if a future tool addition or rename skips the test update.
- **Cross-user ownership boundary on token edits.** `TestUpdateTokenPermissions_NotOwnedReturns404` now seeds the cross-user target token with distinctive `name`/`scope`/`folder_permissions` values and asserts they survive byte-for-byte after the rejected request; a future regression that returns 404 while still calling `SetName` / `SetScope` / `SetPermissions` would be caught.

### Internal
- README's API tokens section now documents that the read-vs-write invariant is enforced on update against the effective post-update state, not just on create, with the matching `400 Bad Request` response.

## [1.5.13.3] - 2026-05-12

### Fixed
- **File-first contract honoured for the full disk lifecycle.** The disk watcher and the startup reconciler now walk `notesRoot/<userUUID>/` recursively instead of just iterating known DB rows, so files added directly to disk (`rsync`, `git pull`, drag-drop, external editor) appear in the UI, files deleted on disk are removed from the index, and folder rename / move cascades that fail their descendant DB update self-heal on the next poll. The new algorithm lives in `internal/notes/reconcile.go` and is shared by `Service.Reconcile` (startup) and the polling watcher. The README and CHANGELOG previously advertised this behaviour for external editors; it now matches the docs across the full lifecycle.
- **Two-tab save race no longer overwrites the accepted save.** `UpdateNoteContent` now takes a striped per-note mutex and re-checks the optimistic-concurrency hash *before* touching the file. Previously, the loser of a concurrent save still wrote its content to disk before the DB rejected it; the watcher then silently backfilled the DB with the loser's content, undoing the winner. The lock and pre-write hash check eliminate both halves of that race. Regression: `TestUpdateNoteContent_RejectsStaleHash` and `TestUpdateNoteContent_ConcurrentSavesConverge`.
- **`UpdateNoteMetadata` rolls back the disk rename when the DB Update fails.** Renaming a note used to leave the file at the new disk_path when the DB update half failed, producing a 404-on-click ghost row. The rename is now reverted on DB failure so disk and DB stay in sync. Regression: `TestUpdateNoteMetadata_RollsBackRenameOnDBFailure`.
- **`Service.Reconcile` signature changed from `(ctx, userID)` to `(ctx, *model.User)` and now returns the number of changes applied.** The reconciler needs the user's UUID to scope its filesystem walk. Callers in `cmd/thornotes/main.go` and the watcher were updated accordingly; tests now fetch the user via `userRepo.GetByID` before calling Reconcile.

### Internal
- `model.NoteWatchRecord` gained `Slug` and `FolderID` fields (needed by the reconciler to detect a stale-disk_path case and repair it in place rather than delete-and-reinsert). `model.FolderTreeItem` gained `DiskPath` for the same reason. SQLite and MySQL `ListAllForWatch` and `Tree` SELECTs were updated to project the new columns.

## [1.5.13.2] - 2026-05-12

### Security
- **Editor preview now sanitised with DOMPurify** — every `marked.parse()` result in `app.js` is run through `DOMPurify.sanitize()` before reaching `innerHTML`, matching what the public share view already did. CSP `script-src 'self'` already blocked inline event handlers, so this is defense-in-depth, but it closes the gap where a note seeded by a compromised API token or an imported zip could ship a payload that relied on browser quirks. `purify.min.js` is now also loaded by the main app shell.
- **Import handler rejects oversized requests before disk spill** — `/api/v1/import` now wraps the request body in `http.MaxBytesReader` before `ParseMultipartForm`. Previously the cap only bounded the in-memory portion; everything above spilled to a temp file, which was a disk-fill vector on small self-hosted VPSes.
- **Import handler reads the full upload** — replaced the buggy `file.Read(buf)` (which ignored the returned byte count and could silently truncate multi-chunk reads) with `io.ReadAll(io.LimitReader(...))` plus an explicit size guard. Adds regression tests for both the partial-read path and the oversized-request rejection.
- **Go toolchain bumped to 1.26.3** — clears `GO-2026-4980` and `GO-2026-4982`, two `html/template` escaper-bypass XSS issues that govulncheck flagged as reachable from `internal/handler/share.go`'s `ExecuteTemplate` call.
- **`golang.org/x/net` upgraded to v0.54.0** — clears `GO-2026-4918` (HTTP/2 infinite loop on a crafted `SETTINGS_MAX_FRAME_SIZE`).
- **`filippo.io/edwards25519` upgraded to v1.2.0** — clears `GO-2026-4503`.
- **CSRF token map now bounded** — each entry is stamped with a 7-day TTL (matches `sessionTTL` in `internal/auth`) and evicted on read. A new `SweepExpiredCSRFTokens()` is called from the existing hourly cleanup goroutine in `cmd/thornotes/main.go`, so long-running instances no longer accumulate one map entry per session that expired without an explicit logout.
- **CSP hardened** — added `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and `frame-ancestors 'none'` to the response policy. `frame-ancestors` supersedes `X-Frame-Options: DENY` for modern browsers; the rest close base-tag injection, form-action redirect XSS, and `<object>`/`<embed>` attack surface.

### Internal
- `gofmt -w` over ten files that had drifted from canonical formatting. No behaviour change.
- **CI image pins.** The `golang:1.26` floating tag was caching as 1.26.2 on the Drone runner with `GOTOOLCHAIN=local`, which refused to honour the new `go 1.26.3` directive in `go.mod`. Pinned the test step (`.drone.yml`), the linux-binary build step, and the `Dockerfile` build stage to `golang:1.26.3` / `golang:1.26.3-alpine` / `golang:1.26.3-bookworm` so a stale runner cache can't break the build.

## [1.5.13.1] - 2026-05-12

### Fixed
- **Folder delete cascades to notes** — deleting a folder now removes every note it (and any descendant folder) contains, instead of orphaning child notes to the root with stale disk paths. The DB schema's `notes.folder_id` foreign key is `ON DELETE SET NULL`, so the previous `DeleteFolder` implementation (which assumed a cascade) left ghost rows in root pointing at files the on-disk `RemoveDir` had just wiped. `DeleteFolder` now walks the folder + descendants explicitly and deletes their notes before dropping the folder row. Added `TestService_DeleteFolder_RemovesChildNotesRecursively` as a regression guard.

## [1.5.13.0] - 2026-05-12

### Changed
- **Journal folder layout** — journal entries are now filed under a shared top-level `Journals/` directory, with named month and day folders. New path: `Journals/{journal name}/{YYYY}/{MM - Month}/{DD - Weekday}.md` — e.g. `Journals/Personal/2025/01 - January/07 - Tuesday.md`. The previous layout (`{journal name}/{YYYY}/{MM}/YYYY-MM-DD.md`) scattered journal roots next to ordinary top-level folders and used opaque numeric month directories. Existing entries on disk are not migrated — clicking **Today** after upgrading materialises the new layout on first use, and old entries remain reachable through the normal folder tree.

## [1.5.12.9] - 2026-05-07

### Fixed
- **Journal timezone resolution** — `time.LoadLocation` now works in Docker and other environments without `/usr/share/zoneinfo`. Importing `time/tzdata` embeds the IANA timezone database directly in the binary, so timezones like `Europe/London` resolve correctly regardless of the host system's timezone data.

## [1.5.12.8] - 2026-04-25

### Changed
- **Desktop App** — removed the Linux AppImage. The how-to guide now documents using Chrome/Edge (PWA install), Firefox (dedicated window / `.desktop` shortcut), and Safari (Add to Dock) to pin Thornotes as a standalone desktop app.
- **CI** — removed `build-desktop` step and AppImage upload from the release pipeline.

## [1.5.12.7] - 2026-04-25

### Fixed
- **Desktop AppImage webkit binary patch** — glob `libwebkit2gtk-4.0.so.37.*` missed the file when linuxdeploy deploys it as the SONAME name `libwebkit2gtk-4.0.so.37` (no version suffix). Broadened to `libwebkit2gtk-4.0.so*` to match regardless of how linuxdeploy names it.

## [1.5.12.6] - 2026-04-25

### Fixed
- **Desktop AppImage WebKit bundling (final)** — replaced the bwrap bind-mount approach (which failed on Arch/CachyOS because `/usr/lib/x86_64-linux-gnu/` doesn't exist, so bwrap can't create the mount point) with a binary patch: the hardcoded helper path `/usr/lib/x86_64-linux-gnu/webkit2gtk-4.0` is patched in the bundled `libwebkit2gtk-4.0.so` to `/tmp/webkit-tn4` (same byte length with null padding), and AppRun creates a symlink at that path pointing at the bundled helpers before launch. No bwrap, no system packages required.

## [1.5.12.5] - 2026-04-25

### Fixed
- **Desktop AppImage is now fully self-contained** — webkit2gtk and its helper processes (`WebKitNetworkProcess`, `WebKitWebProcess`) are bundled inside the AppImage. A bundled `bwrap` (bubblewrap) binary is used to bind-mount the helpers at the absolute path the bundled webkit library expects, making the AppImage work on any distro without requiring any system packages.

## [1.5.12.4] - 2026-04-25

### Fixed
- **Desktop AppImage WebKit bundling (take 2)** — `--exclude-library` in linuxdeploy matches against the SONAME but linuxdeploy copies the fully-versioned filename (e.g. `libwebkit2gtk-4.0.so.37.78.4`), so the pattern silently missed and webkit was still bundled. Switched to an explicit `rm` of webkit and javascriptcoregtk libs from AppDir after linuxdeploy runs but before appimagetool packages, which is reliable regardless of naming.

## [1.5.12.3] - 2026-04-25

### Fixed
- **Desktop AppImage on non-Debian distros (Arch, CachyOS, Fedora, etc.)** — the bundled `libwebkit2gtk-4.0` had the Debian helper path (`/usr/lib/x86_64-linux-gnu/webkit2gtk-4.0/`) hardcoded, causing `WebKitNetworkProcess` to fail on distros with a different layout. WebKit and its helper libraries are now excluded from the AppImage bundle so the system's WebKit is used, which always knows where its own helpers live. Requires `webkit2gtk` (or distro equivalent) installed as a system package — the Desktop App section of the how-to guide now lists install commands for common distros.

## [1.5.12.2] - 2026-04-24

### Changed
- **Documentation** — how-to guide now includes a full Installation section (Docker, binary, build from source), an expanded Desktop App section (setup dialog, session persistence, cannot-connect screen, config file location), and a tips section covering post-install hardening. README quick-start links to the how-to guide and clarifies the first-run registration flow.
- **Release notes** — each GitHub release now includes a Downloads table explaining what each attached file is and links to the how-to guide.

## [1.5.12.1] - 2026-04-24

### Added
- **How-To Guide** (`docs/how-to.md`) — comprehensive walkthrough covering all features: editor, folders, tags, search, sharing, journals, version history, import, themes, API tokens, MCP server, desktop app, and keyboard shortcuts.

## [1.5.12.0] - 2026-04-23

### Added
- **Linux desktop app** — native WebKitGTK window (`desktop/`) that points at your Thornotes server. Distributed as an AppImage attached to each release. First-run setup dialog collects server URL and optional start-on-login. "Cannot connect" overlay with Retry and Change URL actions. Config stored at `~/.config/thornotes/desktop.json`; autostart entry written to `~/.config/autostart/thornotes-desktop.desktop`.
- **Static Linux server binary** — pre-built `thornotes-linux-amd64` (CGO-disabled, no libc dependencies) attached to each GitHub release for non-Docker installs.
- **Non-Docker installation docs** — README now covers: quick-start binary, systemd service unit, and AppImage desktop app install with full first-run and session-persistence details.
- **CI: `build-linux-binary` and `build-desktop` steps** — tag builds now produce and attach the server binary and desktop AppImage to the GitHub release.

## [1.5.11.4] - 2026-04-23

### Fixed
- **Token list layout in the Account modal** — token key prefix is now always shown inline, with no show/hide toggle. Long token names and keys no longer truncate. Settings row alignment corrected.

## [1.5.11.3] - 2026-04-22

### Fixed
- **Editor scroll position was not reset when switching between notes.** Switching notes now reliably resets both the CodeMirror 6 editor scroll and the preview pane to the top. The initial fix placed the reset inside `setValue()`, which caused two regressions: in-note edits (checkbox toggles, inline edits) lost the user's scroll position, and CM6's internal focus handler was restoring `inputState.lastScrollTop` whenever `scrollTop` dropped to 0, undoing the reset the moment the user clicked into the editor. The fix exposes a dedicated `scrollToTop()` method that clears both `scrollDOM.scrollTop` and `inputState.lastScrollTop/lastScrollLeft`; only note-switch code calls it.

## [1.5.11.2] - 2026-04-21

### Fixed
- **`find_folders` MCP tool missed folders that inherited access from a granted ancestor two or more levels up.** An API token scoped to `Work` (with `Work/Projects/Q3` underneath) returned zero results when searching for `"Q3"`, because the filter was building its ancestor-chain map from the search subset, not the full folder tree. Token permissions now filter `find_folders` against the real tree so cascade access works as documented. `list_folders` was unaffected (always gets the full tree). Added 3 integration regression tests covering ancestor cascade, non-leak of ungranted siblings, and descendant visibility on nested grants.

## [1.5.11.1] - 2026-04-20

### Fixed
- **Editing an API token returned "not found" when the saved values matched the current ones** — `SetName` and `SetScope` in the API-token repository treated `RowsAffected == 0` as a missing row, but MySQL's default semantics report 0 for no-op UPDATEs (same value already in place), and SQLite can do the same. Both methods now verify the token exists before returning `ErrNotFound`, so opening the edit modal and clicking Save without changing anything succeeds.
- **Token permissions folder picker now sorts by full display path** — nested folders used to interleave with unrelated top-level folders because the sort keyed on the raw folder name. Sort is now on the rendered `Parent / Child` path so the list reads alphabetically top-down.

### Added
- **Development seed mode** (`--seed-dev` / `THORNOTES_SEED_DEV=true`) — on boot, creates a default `dev` / `devpassword1` user plus an 18-folder tree and 100 seeded notes for local testing. Idempotent: skipped if the `dev` user already exists. Distinct from the welcome/getting-started notes that new real users receive.

## [1.5.11.0] - 2026-04-20

### Added
- **Full token editing from the Account modal** — the **Permissions** button on each token now opens an edit modal that can change the token's name, global scope (Read only vs Read + Write), and folder-level permissions in one form. The `PUT /api/v1/account/tokens/:id/permissions` endpoint accepts `name`, `scope`, and `folder_permissions` (all optional); anything you omit is preserved. Scope changes go live on the very next request (the bearer middleware re-reads each token per call). Downgrading to `read` while any folder row still carries `write` is rejected, mirroring the create-time rule.
- **Collapse the desktop sidebar** — the existing hamburger button in the topbar now works on desktop too: tap it to collapse the sidebar to zero width and reclaim the space, tap again to restore. State persists in `localStorage` so the choice sticks across sessions. Mobile behavior (off-canvas drawer) is unchanged.

### Fixed
- **Token permissions picker now refreshes the folder tree on open** — opening the Account modal or the per-token Permissions modal re-fetches `/api/v1/folders`, so newly created folders appear in the picker without a page reload.

## [1.5.10.2] - 2026-04-18

### Documentation
- **Version history setup guide** — new README section covering how to enable `THORNOTES_ENABLE_GIT_HISTORY`, what happens on first boot (`git init`, `.gitignore`, local identity), what each action commits, the editor UI flow, the `/api/v1/notes/:id/history` endpoints, and disk/bring-your-own-repo caveats. The feature is also surfaced in the Features list and as a commented-out env var in the Docker Compose example.

## [1.5.10.1] - 2026-04-18

### Fixed
- **Folder permissions picker was unusable** — the global `.modal select` rule was forcing the picker's per-folder permission dropdown to 100% width, collapsing the folder-name label to zero width and hiding every row's text. Folder names now render correctly, clicking a label toggles its checkbox, and the dropdown sits at its intrinsic width.

## [1.5.10.0] - 2026-04-18

### Added
- **Fine-grained folder permissions for API tokens** — API tokens can now be scoped to specific folders with per-folder `read` or `write` grants on top of the existing global scope. A token with any folder permissions becomes a whitelist: the MCP handler walks each target's ancestor chain and allows operations only when a grant covers it, with the nearest ancestor winning. Tokens with no folder permissions keep the legacy global-scope behavior. Notes inherit from their parent folder — there is no per-note control. Manage via the **Permissions** button in the Account modal or `PUT /api/v1/account/tokens/:id/permissions`. See the README for the full rule set.
- **Journals setup guide in the README** — documents the journal feature, on-disk layout, the auto-applied `journal entry` tag, the UI flow, and the full `/api/v1/journals` endpoint surface.

## [1.5.9.0] - 2026-04-14

### Added
- **Health check endpoint** — `GET /healthz` returns live database status for load balancers and monitoring. Returns `{"status":"ok"}` when both DB connections are healthy, `{"status":"error"}` with a 503 when either is down. Unauthenticated and safe to ping at any rate.
- **Android app** — the Android APK now builds in CI on every push and attaches to GitHub releases on tagged versions. URL validation (scheme check, case-insensitive, rejects bare `http://`) is extracted into a tested `UrlValidator` class.

### Removed
- **Desktop apps removed** — the Electron (`desktop/`) and Wails (`desktop-wails/`) app stubs have been deleted. Neither was production-ready or maintained.

### Fixed
- **Favicon and page title** — pages now show the thornotes favicon, and note names appear before "thornotes" in the browser tab title.
- **Task list toolbar button** — the ballot-box character is replaced with plain `[ ]` to fix alignment in the formatting toolbar.

## [1.5.8.0] - 2026-04-10

### Fixed
- **Account button now opens immediately** — clicking the account icon in the top-right corner now shows the modal instantly. Previously the modal waited for the token list API call to complete before appearing, making the button feel broken on slow connections.

## [1.5.7.0] - 2026-04-08

### Added
- **User account dropdown** — Settings, Account, and Sign out are now tucked inside a collapsible username menu in the topbar. Keeps the toolbar clean; click the username to expand.
- **Tags row below title** — the tags input moves under the note title into its own row with smaller, dimmer text. Less visual noise while editing.
- **Format Table button** — a new `Fmt` toolbar button (and right-click context menu entry) aligns all columns in a Markdown table by padding cells with whitespace. Works on the table block your cursor is in.
- **Rich right-click context menu** — the editor context menu now includes Bold, Italic, Blockquote, Bullet list, Link, and Format Table alongside the existing Make into table option. Formatting items appear only when text is selected.
- **Table styling in preview** — Markdown tables in the preview pane now render with visible borders, alternating row shading, and a distinct header row.
- **GitHub link in sidebar** — a GitHub icon and link appear in the sidebar footer for quick access to the repo.
- **Per-theme CM6 syntax highlighting** — each of the six themes (Light, Dark, Catppuccin, Nord, Tokyo Night, Solarized) now has its own `HighlightStyle` tuned for readability on that background. Headings, links, keywords, strings, comments, and types all use theme-appropriate colors.
- **Semantic color variables** — all hardcoded error/warning/success/error-bg colors replaced with CSS custom properties (`--color-error`, `--color-warning`, `--color-success`, `--color-error-bg`) defined per theme.
- **Enter to sign in** — pressing Enter in the username or password field submits the sign-in form. Same behaviour on the register form.
- **Interactive checkboxes in preview** — clicking a checkbox in Preview or Split mode toggles `[ ]` / `[x]` in the markdown source and auto-saves.
- **Auto-lint markdown** — a new toggle in Settings > Editor enables a persistent lint panel below the toolbar. Checks for trailing whitespace, hard tabs, multiple blank lines, heading level jumps, missing blank lines before headings, and bare URLs. Each issue is clickable to jump to the offending line. Updates live as you type.
- **Android APK** — new `android/` project (Kotlin, WebView wrapper) that connects to any self-hosted thornotes server. Setup screen stores the server URL; back-navigates within the WebView; sessions persist via cookies. Mirrors the Electron desktop app pattern.

### Changed
- Border radius unified to 3px across context menus, table picker, notifications, and dropdowns.
- Theme list updated in README and features list to reflect all six available themes.

### Added (developer)
- `make android` / `make android-release` targets for building debug and release APKs.
- `build-android` CI job builds the APK on every push and uploads it as a workflow artifact. On version tags, a `release-android` job attaches the unsigned release APK to the GitHub Release.

## [1.5.6.0] - 2026-04-07

### Added
- **Settings modal** — a gear icon in the topbar opens a dedicated Settings panel. Theme selection moves here, giving the topbar a cleaner look and making room for future settings.
- **Auto-collapse sidebar** — folders automatically collapse after 30 seconds of inactivity. Toggleable in Settings > Sidebar. Resets on any mouse, keyboard, or touch activity.
- **Three new themes** — Nord, Tokyo Night, and Solarized Light. All three have full CSS variable coverage including editor, sidebar, modals, code blocks, and notifications.

### Changed
- Theme selector removed from topbar; now lives in the Settings modal under Appearance.

### Added (developer)
- MySQL integration test suite (`internal/repository/mysql/repos_test.go`) — run against a real MySQL server by setting `THORNOTES_MYSQL_TEST_DSN`. All tests skip gracefully without the env var.
- Comprehensive test coverage improvements across `db`, `handler`, `notes`, `apperror`, and `repository/sqlite` packages.

## [1.5.5.1] - 2026-04-05

### Changed
- **Preview Edit live render** — typing in the inline editor now updates the rendered preview instantly on every keystroke. The raw markdown textarea sits above a live output panel (blue border) so you see formatted output as you type — `##` becomes an `<h2>` the moment you add the space.

## [1.5.5.0] - 2026-04-05

### Added
- **Table size picker** — clicking the Table toolbar button now opens an 8×8 grid picker. Hover to select dimensions, click to insert a table of that size. Tabular selections still convert to Markdown tables directly. Dismiss with Escape, click-outside, or a second click on the button.
- **Preview Edit mode** (`Pedit` toolbar button) — renders the note as a full-width preview. Click any block (paragraph, heading, list, code fence, table, etc.) to replace it with an inline textarea pre-filled with that block's raw Markdown. `Ctrl+Enter` or click-away saves and re-renders; `Escape` cancels. Auto-saves on commit. Mode is persisted to `localStorage` across sessions.

## [1.5.4.2] - 2026-04-05

### Changed
- Disabled Wails CI job temporarily while webkit2gtk dependency install is stabilised.

## [1.5.4.1] - 2026-04-05

### Added
- **Wails desktop app** — Go-native alternative to the Electron wrapper (`desktop-wails/`). Uses OS native webview, system tray, and config persistence in `~/.config/thornotes-wails/`. ~10–15 MB vs ~150 MB for Electron.
- **`docker-compose.yml`** — local MariaDB 11 service matching CI credentials exactly. `make test-db-up` starts it, `make test-with-db` runs the full Go test suite against it.
- **Wails config persistence tests** — `desktop-wails/internal/config` package with `Load`/`Save` functions and 11 new tests covering: missing file, valid JSON, invalid JSON, unknown fields, round-trip, directory creation, overwrite, and empty config.
- **Full Wails CI build** — `test-wails` job installs webkit2gtk + builds with CGO + runs `go test -race ./...` with coverage report. Pinned to `ubuntu-22.04`.

### Fixed
- **Line number toggle** — the `#` toolbar button now correctly shows and hides line numbers. The CM6 bundle was missing `lineNumbers()` in its extensions, so the gutter DOM elements were never rendered and the CSS toggle had nothing to act on.

## [1.5.4.0] - 2026-04-04

### Added
- **Desktop app** — Electron wrapper (`desktop/`) connects to any thornotes server (local or remote). Includes setup screen, system tray with context menu, config persistence in OS user-data directory, and graceful fallback to setup on connection failure.
- **Split view** — new toolbar button shows editor and live preview side-by-side (stacks vertically on mobile). View mode persisted to `localStorage`.
- **Insert Markdown table** — toolbar button inserts a blank GFM table template, or converts selected tabular text to a Markdown table.
- **CSV/Excel paste detection** — pasting tabular content (TSV from Excel, RFC 4180 CSV) shows an inline conversion bar offering to reformat as a Markdown table.
- **Right-click "Make into table"** — selecting text and right-clicking the editor shows a context menu option to convert selected delimited content to a Markdown table.

### Tests
- `web/static/js/table-utils.test.js` — 31 JS unit tests for CSV/TSV parsing and Markdown table generation (using Node built-in `node:test`).
- `desktop/lib.test.js` — 31 JS unit tests for desktop URL validation and config merge helpers.

### CI
- New `test-js` job runs all JS unit tests on every push.
- New `build-desktop` job syntax-checks all desktop sources (`node --check`).
- Go `test` job now emits a coverage summary (`go tool cover -func`).
- `build-push` now requires all four CI jobs to pass before proceeding.

## [1.5.3.1] - 2026-04-04

### Added
- **Logo mark in topbar** — the app icon now appears alongside the "thornotes" wordmark in the top bar.

### Changed
- **Refined app icon** — `icon-192.svg` and `icon-512.svg` updated to a clean teardrop/flame mark on a dark background, replacing the "tn" text icon.

### Fixed
- **Folder select clears active note** — switching to a folder now resets `currentNote` so stale note state can't bleed into the folder view.
- **Note open clears active folder** — opening a note now resets `currentFolderId`, keeping folder and note selection mutually exclusive.

## [1.5.3.0] - 2026-04-03

### Fixed
- **No spurious auto-save on note open** — opening a note no longer immediately triggers an auto-save. A `_loadingNote` flag suppresses the CodeMirror `updateListener` while content is loaded programmatically, so the save timer only fires on genuine user edits.

### Tests
- Added 29 integration tests covering: move note, move folder, import handler, PATCH-returns-slug, and account token CRUD.
- `UpdateNoteMetadata` service tests verify slug recomputation and disk path rename on title change.

## [1.5.2.0] - 2026-04-03

### Changed
- **URL updates when note title changes** — renaming a note in the titlebar now updates the browser URL to reflect the new slug immediately, via `history.replaceState`. The PATCH response now returns the server-computed slug and title so the client stays in sync.
- **Faster sidebar update on title rename** — the in-memory note list (`notesByFolder` / `rootNotes`) is updated immediately before `renderTree()` is called, so the sidebar reflects the new title without waiting for a full tree reload.

## [1.5.1.0] - 2026-04-03

### Added
- **Rename note from context menu** — right-clicking a note in the sidebar now shows a Rename option (alongside Open and Delete). Prompts for a new title, PATCHes the note, and updates the titlebar and tree immediately.
- **Delete key shortcut** — pressing Delete when a note is open (and no text field or the editor has focus) confirms and deletes the current note. Safe: the shortcut is suppressed when the cursor is inside the CM6 editor, the title input, the tags field, or any other text input.

## [1.5.0.0] - 2026-04-03

### Added
- **Full CRUD MCP tools** — 7 new write tools expand the MCP server from read-heavy to fully operational:
  - `rename_note` — update a note's title and/or tags without touching content
  - `move_note` — move a note to a different folder or to root
  - `delete_note` — permanently delete a note and its `.md` file
  - `create_folder` — create a folder (optionally nested)
  - `rename_folder` — rename a folder; all descendant disk paths updated atomically
  - `move_folder` — reparent a folder; circular moves are rejected
  - `delete_folder` — delete a folder and all its contents
- **Detailed tool descriptions** — every MCP tool now carries a rich description: what it returns, field names and types, common workflows, constraints, and tips. Makes the tools self-documenting for any LLM.
- All new write tools respect the API token read/write scope introduced in v1.4.0.0.

## [1.4.1.0] - 2026-04-03

### Added
- **Line count in status bar** — the editor footer now shows character count and line count (e.g. `1 234 chars · 42 lines`).
- **Line numbers toggle** — a `#` button in the editor toolbar shows or hides line numbers. Preference is persisted in `localStorage`.
- **MCP client setup in Account modal** — the Account modal now includes collapsible setup guides for Claude Desktop (dynamic JSON config with a Copy button) and Open WebUI (step-by-step with Docker host note).

## [1.4.0.0] - 2026-04-03

### Added
- **Import** — new `POST /api/v1/import` endpoint and sidebar "↑ Import" button. Accepts a single `.md` file (imported as a root-level note) or a `.zip` archive of Markdown files (folders in the ZIP become folders in thornotes, up to 10 MB). Duplicate note titles in the same folder are silently skipped.
- **Folder right-click context menu** — right-clicking a folder in the sidebar now shows a context menu with Rename and Delete actions, mirroring the existing note context menu.
- **UUID-based disk paths** — user data directories are now stored under a UUID (`notes/<uuid>/`) rather than the integer database ID. A startup migration backfills UUIDs for existing users and renames their directories atomically.
- **API token scopes** — API tokens used for MCP can now be created with "Read + Write" (default) or "Read only" scope. The scope badge is shown in the token list. Read-only tokens reject write tools (`create_note`, `update_note`) with a `403` response.
- **Descriptive error messages** — timezone errors now include an example IANA timezone name; invalid ID parameters report the expected format; all service layer errors carry human-readable messages.

## [1.3.0.0] - 2026-04-03

### Added
- **Wiki-style note links** — type `[[Note Title]]` in any note to link to another note. In the preview pane, resolved links are clickable and open the target note immediately. Unresolved links render in a muted style. Links on share pages render as plain text. The link resolver builds a title map from all currently loaded notes (root + expanded folders).
- **Folder overview** — clicking a folder in the sidebar now opens a card grid in the main pane showing all notes in that folder. Each card displays the note title, tags, and a content snippet (first 200 characters, lazily fetched in parallel for up to 20 notes). Clicking a card opens the note.
- **Rename "Unsorted" → "Root"** — the catch-all section at the bottom of the sidebar is now labelled "Root" throughout the UI, comments, and documentation. Notes without a folder live in Root; dragging a note to Root clears its folder assignment.

## [1.2.0.0] - 2026-04-03

### Added
- **Multi-theme system** — replaces the dark/light toggle with a 4-option dropdown: Auto, Light, Dark, Catppuccin Mocha. Auto tracks OS preference and live-switches when it changes. All 107 `body.dark` overrides refactored into ~50 CSS custom properties. Catppuccin Mocha includes matching editor colors (CM6) and syntax highlighting (`highlight-catppuccin-mocha.min.css`). No FOUC: theme is resolved and applied in a blocking `<head>` script before first paint, including the hljs CSS href swap.

## [1.1.1.0] - 2026-04-03

### Added
- **Dark mode on shared note preview** — the `/s/:token` share page now respects the visitor's OS dark mode preference. Uses `prefers-color-scheme` media queries: dark background (`#1a1a1a`), light text, adapted code blocks and blockquotes. Syntax highlighting swaps to `highlight-github-dark.min.css` via CSS `media` attribute — no JS, no flash.

## [1.1.0.0] - 2026-04-03

### Added
- **Move notes and folders** — drag or right-click to move any note into a folder (or back to the root). Folders can be reparented to any other folder (with circular-reference protection). Full cascade: moving a folder renames all descendant disk paths in one transaction. File is moved on disk before DB update; disk rename rolls back automatically on DB failure.

### Security
- **Path traversal fix (HIGH)** — folder names containing `..` or `/` are now rejected at the service layer in `CreateFolder` and `RenameFolder`. `filepath.Join("1", "../2")` evaluates to `"2"` in Go, which mapped attacker user_id=1's folder into user_id=2's root directory. The previous `safePath` guard only prevented escaping `notesRoot` entirely; it did not block cross-user traversal within it. Fix: `filepath.Base(name) != name || name == ".." || name == "."` guard added to both operations. Covers `CreateJournal` automatically (it calls `CreateFolder` internally).

## [1.0.0.0] - 2026-04-02

### Changed
- **v1.0** — first stable release.

## [0.19.4.0] - 2026-04-02

### Changed
- **Test coverage** — pushed line coverage from 64.4% → 70.5% (+920 lines of tests across 11 files). New coverage spans `apperror`, `auth` BearerMiddleware, `config` envDuration, handler account/events/history/share unit tests, `notes` git commit-delete/rename paths, `notes` NoteContext, and `security` CSRF gin middleware + rate limiter gin middleware.

## [0.19.3.0] - 2026-04-02

### Fixed
- **bcrypt cost in tests** — `auth.NewService` uses bcrypt cost 12 (production default). On GitHub Actions 2-core runners this takes ~1.5 s/hash; with 136 handler tests each performing register+login that pushed the suite past the 10-minute CI timeout. Added `NewServiceForTest(users, sessions, allowRegistration bool)` that uses `bcrypt.MinCost` (cost 4) and updated all test helpers in `internal/auth`, `internal/handler`, and `internal/router` to use it.

## [0.19.2.0] - 2026-04-02

### Fixed
- **AuthRateLimiter goroutine leak** — `cleanupLoop` used `for range ticker.C` which blocks forever (stopping a ticker does not close its channel). Every test client created a new `AuthRateLimiter`, leaking one goroutine per test. With 70+ MCP handler tests this accumulated thousands of idle goroutines, degrading the Go scheduler enough to push the handler test suite past the 10-minute timeout in CI. Added a `Stop()` method that closes a `stopCh` channel and rewrote `cleanupLoop` to `select` on both `ticker.C` and `stopCh`. Wired `t.Cleanup(rateLimiter.Stop)` into all test helpers and `rateLimiter.Stop()` into the main graceful shutdown.

### Changed
- **README** — updated editor description from EasyMDE to CodeMirror 6; refreshed screenshots.

## [0.19.1.0] - 2026-04-02

### Fixed
- **Service worker stale cache** — the PWA service worker cache name was stuck at `v0.13.6.0` since the CodeMirror 6 migration (v0.16.0.0). Browsers with the app installed as a PWA received a fresh `app.html` (network-first) that loads `codemirror6.min.js`, but the cached `app.js` still called `new EasyMDE()`, causing the editor to fail silently. Bumped cache to `v0.19.0.0`, swapped EasyMDE assets for `codemirror6.min.js`, and removed `purify.min.js` (no longer referenced).
- **golangci-lint CI timeout** — added `run: timeout: 5m` to `.golangci.yml`. The go-git transitive dependency tree pushed lint analysis past the default 1-minute limit on cold CI runners (observed: ~78s → timeout).

## [0.19.0.0] - 2026-04-02

### Added
- **Version history UI** — a "History" button appears in the editor titlebar when a note is open. Clicking it opens a modal showing up to 50 past git commits for that note (newest first), with timestamps formatted as relative time (e.g. "5m ago"). Selecting an entry loads the note content at that commit in a read-only preview pane. A "Restore this version" button replaces the current note content with the selected version and commits the restoration to history. When git history is not enabled, the modal shows a friendly message with the flag to use. Fully dark-mode aware with mobile-responsive layout (single-column on narrow screens).

## [0.18.0.0] - 2026-04-02

### Added
- **Git-backed version history** — every note save, delete, and folder rename is recorded as a git commit in the notes directory when `--enable-git-history` / `THORNOTES_ENABLE_GIT_HISTORY=true` is set. Uses [go-git](https://github.com/go-git/go-git) (pure Go, no git binary required). A `.gitignore` for thornotes temp files is written on first run.
  - `GET /api/v1/notes/:id/history` — list commits for a note, newest first. Optional `limit` query param (default 50, 0 = unlimited).
  - `GET /api/v1/notes/:id/history/:sha` — retrieve a note's content at a specific commit.
  - `POST /api/v1/notes/:id/history/:sha/restore` — restore a note to a past commit (requires `content_hash` body field for optimistic concurrency). The restoration is itself committed to history.
  - All three endpoints return HTTP 501 when git history is not enabled.

## [0.17.0.0] - 2026-04-02

### Added
- **Deep linking** — note URLs now reflect the folder path and note slug (e.g. `/My-Folder/my-note`). Navigating directly to a deep link or refreshing the page opens the correct note. Browser back/forward work across note navigation. The app shell is served for all non-API paths so deep links survive a hard refresh. `document.title` updates to show the open note name.

## [0.16.0.0] - 2026-04-02

### Changed
- **CodeMirror 6 editor** — replaced EasyMDE (CodeMirror 5, 320KB) with a CodeMirror 6 setup (`@codemirror/view`, `@codemirror/state`, `@codemirror/commands`, `@codemirror/lang-markdown`, `@codemirror/language`). Bundled with bun into `vendor/codemirror6.min.js` (493KB). Features: markdown syntax highlighting in the editor, line wrapping, full undo/redo via CM6 history, custom VS Code-dark and light themes with live switching, soft keyboard–friendly touch interaction.
- **New toolbar** — replaced Font Awesome icon toolbar with a clean text-button toolbar: Bold, Italic, H#, Blockquote, Bullet List, Numbered List, Link, Preview toggle, Undo, Redo. All formatting commands operate on the current selection or insert at cursor.
- **Preview toggle** — "Preview" toolbar button switches the editor area to a rendered markdown view (using the existing `marked` + `highlight.js` pipeline). Clicking again returns to the raw editor. Preview updates live while typing when open.
- **Dark mode** — CM6 theme switches immediately when the dark mode toggle is flipped via `EditorView.dispatch` with a `Compartment` reconfigure, matching the existing `#1e1e1e` / `#d4d4d4` VS Code palette.
- **Build target** — `make build-cm6` rebuilds the vendor bundle from `web/cm6-bundle/index.js` using bun.

## [0.15.0.0] - 2026-04-02

### Added
- **LLM context endpoint** — `GET /api/v1/notes/context` returns all of a user's note content concatenated into a single markdown string, ready to paste into an LLM prompt. Optional `folder_id` query parameter restricts output to a single folder. Response: `{ context, note_count, truncated, char_limit }`. Truncates at 200,000 characters (oldest notes first, newest preserved). Also exposed as MCP resource `notes://context`.

## [0.14.1.0] - 2026-04-01

### Fixed
- **Notes root writable check at startup** — `NewFileStore` now creates a temporary probe file in the notes directory immediately after `MkdirAll`. If the directory exists but is read-only (e.g. a read-only bind mount, wrong ownership, `chmod 555`) the process exits with a clear `notes root "..." is not writable` error instead of starting successfully and failing silently on the first save.

## [0.14.0.0] - 2026-04-01

### Changed
- **MCP transport upgraded to Streamable HTTP (2025-03-26)** — the previous implementation used the older `2024-11-05` JSON-only POST transport. The new transport adds:
  - `GET /mcp` — server-sent event stream for server-initiated messages; thornotes holds it open with 25-second keepalive comments (no server-push messages yet).
  - `DELETE /mcp` — terminates a session.
  - **Session management** — `initialize` generates a cryptographically random session ID returned in the `Mcp-Session-Id` response header; clients include it in subsequent requests; unknown session IDs return `404`.
  - **Notifications return `202`** — any JSON-RPC message without an `id` field (notifications) returns `202 Accepted` with no body, matching the spec. Previously only `notifications/initialized` was handled this way.
  - **Batch requests** — POST body may be a JSON array of JSON-RPC messages; responses are collected and returned as a JSON array; all-notification batches return `202`.
  - Protocol version field updated from `2024-11-05` to `2025-03-26`.

## [0.13.6.0] - 2026-04-01

### Fixed
- **Copy button works in non-HTTPS contexts** — `navigator.clipboard` is unavailable on HTTP (e.g. `http://192.168.x.x:8080`); the `.catch(() => {})` silently swallowed the error so the "Token copied" notification fired but nothing reached the clipboard. Added a `copyToClipboard` helper with a `document.execCommand('copy')` fallback. Fixes the token copy button in the account modal and the share-link copy button.
- **Service worker cache bumped** — cache key updated to `thornotes-v0.13.6.0` so browsers with the stale cached `app.js` pick up the fix on next load.

## [0.13.5.0] - 2026-04-01

### Fixed
- **MariaDB virtual column syntax** — `parent_id_key` in the `folders` table was defined as `BIGINT NOT NULL AS (expr) VIRTUAL`. MySQL 8.0 accepts `NOT NULL` before `AS`, but MariaDB requires the constraint to come after the generated column clause. MariaDB also does not accept `NOT NULL` on a `VIRTUAL` column at all. The `NOT NULL` constraint was removed; it was semantically redundant since `COALESCE(parent_id, 0)` never returns NULL. Fixes migration failure (`Error 1064`) on MariaDB 11 introduced in v0.7.0.0.

## [0.13.4.0] - 2026-04-01

### Fixed
- **Dirty migration recovery now uses `Force(-1)` instead of `Force(0)`** — `Force(0)` caused golang-migrate to look for a non-existent version 0 down file, producing a "no migration found for version 0" error. `Force(-1)` is the correct way to clear version tracking entirely; `Up()` then re-runs all migrations from scratch, which is safe because all up migrations use `CREATE TABLE IF NOT EXISTS`.

### Added
- **MariaDB/MySQL integration tests** — three tests in `internal/db/mysql_test.go` run when `THORNOTES_TEST_MYSQL_DSN` is set: migration correctness (all 6 tables exist), idempotency (second `OpenMySQL` call is a no-op), and dirty state recovery (manually marks version 1 dirty, verifies next open self-heals). CI test job now spins up a `mariadb:11` service container and sets the DSN automatically.

## [0.13.3.0] - 2026-04-01

### Fixed
- **MariaDB/MySQL migrations now run correctly** — the `go-sql-driver/mysql` driver rejects SQL files containing more than one semicolon-separated statement unless `multiStatements=true` is set in the DSN. Migration files (e.g. `001_initial.up.sql`) contain multiple `CREATE TABLE` statements, causing a syntax error on first startup. Migrations now use a separate short-lived connection with `multiStatements=true`; the main connection pool keeps it off to avoid any multi-statement injection risk in the app itself.

## [0.13.2.0] - 2026-04-01

### Fixed
- **golangci-lint config format** — `.golangci.yml` was written in v2 format (`version: "2"`, `linters.default`, `linters.settings`) but the CI action installs v1.x. Rewrote in v1 format: `disable-all: true` replaces `default: none`, `linters-settings` is a top-level key. Linter set is unchanged.

## [0.13.1.0] - 2026-04-01

### Fixed
- **Dirty migration state self-heals on restart** — if a previous container start was interrupted mid-migration (e.g. the database was not fully ready despite the healthcheck), `golang-migrate` marks the schema version as dirty and refuses to start on the next run. thornotes now detects `ErrDirty`, forces back to the last clean version, and retries the failed migration automatically. All `up` migrations use `CREATE TABLE IF NOT EXISTS` so re-running a partially applied migration is safe. Affects both MySQL/MariaDB and SQLite drivers.

## [0.13.0.0] - 2026-04-01

### Added
- **golangci-lint config** — `.golangci.yml` added with an explicit linter set (`errcheck`, `govet`, `staticcheck`, `gosimple`, `ineffassign`, `unused`) using `default: none`. Lint rules are now reproducible locally and in CI regardless of golangci-lint version changes.
- **Multi-arch Docker images** — CI now builds and pushes `linux/amd64` and `linux/arm64` in a single manifest. Self-hosters on Raspberry Pi, ARM NAS devices, or Apple Silicon can pull the native image without emulation.
- **Docker smoke test** — a `smoke-test` CI job runs after `build-push`. It pulls the freshly pushed image, starts a container with a temporary data directory, and verifies HTTP 200 on `/`. The GitHub release job now requires the smoke test to pass before it runs.

## [0.12.2.0] - 2026-04-01

### Changed
- **MariaDB Compose example** — the Docker Compose example now uses `mariadb:11` instead of `mysql:8.0`, with `MARIADB_*` environment variables and the correct `healthcheck.sh` healthcheck.
- **Database connection config split** — `THORNOTES_DB_DSN` is replaced by four discrete variables: `THORNOTES_DB_HOST` (default `localhost:3306`), `THORNOTES_DB_NAME` (default `thornotes`), `THORNOTES_DB_USER`, and `THORNOTES_DB_PASSWORD`. The DSN is assembled internally. Equivalent CLI flags: `--db-host`, `--db-name`, `--db-user`, `--db-password`.

## [0.12.1.0] - 2026-04-01

### Fixed
- **CSP: inline event handlers migrated to `addEventListener`** — since v0.6.0.0 the Content Security Policy has used `script-src 'self'` without `'unsafe-inline'`, but `app.html` still had 33 `onclick`/`onchange`/`oninput` attributes and the tree/token/journal dynamic HTML was injecting `onclick` strings via `innerHTML`. Browsers enforcing the CSP silently blocked every handler, making the entire UI non-interactive. All static inline handlers are now bound via `addEventListener` at the bottom of `app.js`; dynamic handlers use `data-action`/`data-*-id` attributes with event delegation on the container elements.
- **Service worker cache bump** — cache key updated from `thornotes-v0.9.0.0` to `thornotes-v0.12.1.0` so browsers with the stale cached `app.js` pick up the fix immediately on next load.

## [0.12.0.0] - 2026-04-01

### Added
- **Startup reconciliation** — on boot, thornotes now scans every note on disk and updates the DB for any whose content hash has changed (e.g. after a crash or external edit). Previously this scan existed in code but was never wired up at startup.
- **Reconciliation progress logging** — `Reconcile` logs `reconcile: starting` with the total note count, then logs progress every 100 notes (`reconcile: progress {i}/{total}`), then logs `reconcile: complete`. Self-hosters with large corpora will see live progress instead of silence.
- **`--skip-reconciliation` / `THORNOTES_SKIP_RECONCILIATION`** — flag to bypass the startup scan on trusted restarts where it isn't needed, eliminating the delay entirely.

## [0.11.0.0] - 2026-04-01

### Added
- **Disk-full error handling** — when `FileStore.Write()` fails with `ENOSPC`, the server returns HTTP 507 (Insufficient Storage) instead of silently dropping the save. The auto-save handler in the browser detects 507 and shows a persistent red banner: "Your disk is full — note could not be saved." with a dismiss button. Prevents silent data loss for self-hosters with small disks.

## [0.10.0.0] - 2026-04-01

### Added
- **Timezone-aware journal "today"** — `GET /api/v1/journals/{id}/today` now accepts a `?tz=` query parameter (e.g. `?tz=America/New_York`). The server uses `time.LoadLocation` to compute the correct local date for the user. Without the parameter the server falls back to UTC (previous behaviour). The frontend passes the browser's IANA timezone via `Intl.DateTimeFormat().resolvedOptions().timeZone`. Invalid timezone strings return HTTP 400.

## [0.9.0.0] - 2026-04-01

### Added
- **Progressive Web App (PWA)** — thornotes is now installable on desktop and mobile via the browser's "Add to Home Screen" / "Install" prompt
- **PWA manifest** (`/static/manifest.json`) — defines app name, theme colour, icons, standalone display mode, and portrait orientation
- **Service worker** (`/sw.js`) — caches static assets (JS, CSS, fonts, icons) for fast loads and basic offline support; network-first for the app shell, cache-first for static files, network-only for API calls
- **App icons** — SVG icons at 192×192 and 512×512 for home screen and splash screens (`/static/icons/`)
- **Responsive layout** — sidebar collapses off-canvas on screens ≤ 640 px wide; hamburger toggle button in the topbar opens/closes it; a backdrop overlay closes it on tap
- **Touch-friendly tap targets** — all buttons, tree items, and interactive elements raised to ≥ 32–44 px height
- **Safe-area insets** — `env(safe-area-inset-*)` padding applied to body and sidebar so content clears notches and home-indicator bars on iOS/Android
- **Dynamic viewport height** — `height: 100dvh` (with `100vh` fallback) prevents layout being obscured by mobile browser chrome
- **Bottom-sheet modals** — on mobile, modals slide up from the bottom edge with safe-area padding so buttons are not hidden behind the home indicator
- **Auto-close sidebar on note open** — opening a note on mobile automatically closes the sidebar so the editor is immediately visible

## [0.8.0.0] - 2026-04-01

### Changed
- **zerolog replaces `log/slog`** — structured JSON logging (zero-alloc) via `github.com/rs/zerolog`; human-readable console output in development
- **gin replaces stdlib `net/http` mux** — `github.com/gin-gonic/gin` adds panic recovery, per-request access logging (method/path/status/latency/IP), and cleaner route groups
- All handler signatures converted from `(w http.ResponseWriter, r *http.Request)` to `func(c *gin.Context)`
- All middleware (session, bearer, CSRF, rate-limiter, secure headers) converted to `gin.HandlerFunc`
- `SessionMiddleware` and `BearerMiddleware` now return `gin.HandlerFunc` instead of wrapping `http.Handler`

## [0.7.0.0] - 2026-04-01

### Added
- **MySQL support** — set `THORNOTES_DB_DRIVER=mysql` and `THORNOTES_DB_DSN=user:pass@tcp(host:3306)/dbname?parseTime=true` to use MySQL 8.0+ instead of SQLite; all repositories implemented against `database/sql`; migrations embedded in `internal/db/mysql_migrations/`
- Full-text search on MySQL uses a `FULLTEXT` index with `MATCH...AGAINST` in boolean mode (InnoDB)
- Docker Compose with MySQL example added to README
- `THORNOTES_DB_DRIVER` / `--db-driver` and `THORNOTES_DB_DSN` / `--db-dsn` config options

## [0.6.0.0] - 2026-04-01

### Security
- **API tokens now stored as SHA-256 hashes** — raw tokens are returned once on creation and never stored; `GetByToken` hashes before lookup; DB migration 004 renames `token` → `token_hash` and adds `prefix` column for display. Existing tokens are invalidated — regenerate after upgrade.
- **SHA-pinned GitHub Actions** — all third-party actions in CI workflow pinned to immutable commit SHAs (with version tag comments) preventing supply chain attacks via mutable tags
- **`THORNOTES_SECURE_COOKIES` / `--secure-cookies`** — new config option sets the `Secure` flag on session cookies (default `false`; enable when serving over HTTPS)
- **DOMPurify on shared notes** — the public `/s/{token}` share page now sanitizes Markdown-rendered HTML via DOMPurify v3.2.4 (self-hosted) before writing to `innerHTML`, preventing stored XSS via malicious note content
- **CSP `unsafe-inline` removed from `script-src`** — the share page inline script was moved to `web/static/js/share.js`, allowing the CSP to drop `'unsafe-inline'` from `script-src`; inline event-handler injection no longer executes

### Documentation
- Added `THORNOTES_SECURE_COOKIES` to README configuration table and Dockerfile comments
- Added Docker Compose example to README
- Added vibe-coded research disclaimer to README

## [0.5.0.0] - 2026-04-01

### Added
- **Daily journal** — create named journals (e.g. "Personal", "Work") and open today's entry with one click; entries are auto-named `YYYY-MM-DD.md` and filed under `{journal name}/{year}/{month}/`, auto-tagged with "journal entry" and the journal name
- Multiple journals supported; sidebar shows a direct Today button for single journals or a dropdown picker for multiple
- **Getting Started note** — every new user gets a "Getting Started" note in their root folder on registration documenting all app features
- **`GET /api/v1/notes/all`** — new REST endpoint listing all notes across every folder in one call (includes `folder_id` on each item)
- **`folder_id` on note list items** — all listing responses now include `folder_id` so callers know where each note lives without a separate lookup
- **MCP improvements for LLM use** — `list_notes` with no `folder_id` now returns all notes across all folders; `search_notes` accepts a `tags` array filter; `create_note` accepts `tags`; `resources/list` enumerates all notes (not just root); tool descriptions rewritten to be LLM-actionable

### Changed
- `NoteListItem` model now includes `folder_id` field (non-breaking addition)
- MCP `list_notes` with no `folder_id` now returns all notes instead of root-only

## [0.4.0.0] - 2026-04-01

### Added
- Syntax highlighting for fenced code blocks in the editor preview and shared note pages — specify the language after the opening fence (e.g. ` ```go `, ` ```yaml `, ` ```json `) and the preview renders with full colour highlighting
- 180+ languages supported via [highlight.js](https://highlightjs.org/) (self-hosted, no CDN dependency)
- Highlight theme automatically follows the app's dark/light mode: GitHub light in light mode, GitHub Dark in dark mode

## [0.3.0.0] - 2026-03-30

### Added
- Disk watcher — polls `THORNOTES_NOTES_ROOT` every `THORNOTES_WATCH_INTERVAL` (default 30s) for file changes made outside the app (e.g. external editor, `rsync`, git checkout)
- When a file changes on disk, the DB is updated and connected browser tabs receive a `notes_changed` SSE event and auto-refresh the tree and open note
- `GET /api/v1/events` — Server-Sent Events endpoint (session-authenticated); each user has their own event stream
- `internal/hub` — per-user pub/sub hub wiring the watcher to open SSE connections
- `THORNOTES_WATCH_INTERVAL` env var / `--watch-interval` flag — set to `0` to disable the watcher

### Fixed
- Startup `Reconcile()` now covers notes in folders, not just root/unsorted notes (was using `ListByFolder(nil)` which returns root-only; now uses `ListAllForWatch`)

## [0.2.0.0] - 2026-03-29

### Added
- MCP (Model Context Protocol) server at `POST /mcp` — exposes notes as resources and tools for AI assistants (Claude Desktop, Cursor, etc.)
- API token authentication — bearer tokens with `tn_` prefix, managed per-user from the account page
- Account page modal — create/revoke API tokens, view MCP endpoint URL and connection snippet
- `api_tokens` DB table — stores tokens with `name`, `last_used_at` (async background update), and per-user scoping
- MCP tools: `search_notes`, `get_note`, `list_notes`, `create_note`, `update_note`, `list_folders`
- MCP resources: notes exposed as `note://{id}` URIs with `text/markdown` MIME type
- `BearerMiddleware` in `internal/auth` — validates `Authorization: Bearer <token>` header, loads user into request context
- One-time token reveal UI — full token shown only on creation, masked thereafter
- Dark mode support for account modal

## [0.1.0.0] - 2026-03-29

### Fixed
- Missing `GET /api/v1/notes/root` route registration caused 404 on initial load
- Root (unsorted) notes not shown after login — `loadFolderTree` now fetches root notes in parallel with folders
- EasyMDE editor crash (`null.insertBefore`) when textarea was not attached to DOM before initialization
- Share page rendered blank content — `html/template` double-escaped note content in `<script>` context; now embedded via hidden `<pre>` element read with `textContent`
- EasyMDE toolbar icons invisible due to CDN font-awesome blocked by CSP — self-hosted font-awesome 4.7.0, added `font-src 'self'` to CSP header

### Added
- `web/static/css/font-awesome.min.css` and `web/static/fonts/` — self-hosted font-awesome 4.7.0 for CSP compliance
- `internal/security/headers_test.go` — unit tests for `SecureHeaders` middleware covering all response headers
- Initial `VERSION` file
