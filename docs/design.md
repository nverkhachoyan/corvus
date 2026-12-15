# Design

Current architecture, module layout, and data model for Corvus. Product scope
lives in [vision.md](vision.md); web UI behavior lives in [ui.md](ui.md).

## Shape

Corvus runs as a single Node process on the machine holding your study
repositories. It binds to `127.0.0.1` and is accessed locally, over SSH port
forwarding, or through Tailscale. The always-on deployment and its pull-based
deploys are described in [deploy.md](deploy.md).

`http/guard.ts` protects local API endpoints from cross-site requests:

- `Host` must be a loopback host or `*.ts.net` (prevents DNS rebinding).
- Mutating requests with an `Origin` header must be same-origin or another
  loopback hostname on the same port. Requests without `Origin` (CLI, `curl`)
  are allowed.
- Request bodies are capped at 4 MB, except PDF uploads (100 MB).

```text
 Browser ──HTTP/SSE──▶ ┌──────────────── apps/server ────────────────┐
                       │ http ──▶ agent ──tools──▶ sources ◀── watcher│
                       │            │                 │        + git  │
                       │            ▼                 ▼               │
                       │        artifacts           index (FTS5)      │
                       │            │                 │               │
                       │            └──────▶ store ◀──┘               │
                       └── data/corvus.db, uploads/, books/, ingest/ ┘
                                     │               │
                       agent CLIs (via           tools/pdf-extract
                       `corvus mcp`)             (Python via uv/execFile)
```

There is no background job queue or separate worker process.

## Modules (`apps/server/src/`)

| Module            | Responsibility                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `sources/`        | `Source` interface, git/folder/file/book sources, refs, path safety                            |
| `store/`          | SQLite connection (`node:sqlite`) and numbered SQL migrations                                  |
| `config.ts`       | Data directory and port from environment variables                                             |
| `settings.ts`     | Global settings (default model, `showThinking`)                                                |
| `notebooks/`      | Notebook CRUD, cover images, cached overview, pick-up rows and prompts                         |
| `podcasts/`       | Two-host audio overviews: store, prompts, script generation, Gemini TTS, ffmpeg runner         |
| `registry.ts`     | Source registration, loading, and removal                                                      |
| `remotes.ts`      | Cloned git sources: add, pull and re-index, hourly pulls                                       |
| `index/`          | Chunking, FTS5 indexing, incremental re-index, and search                                      |
| `watch/`          | Chokidar file watchers for incremental re-indexing                                             |
| `agent/`          | System prompt, workspace/book/review context builders, tool definitions                        |
| `artifacts/`      | Quiz and flashcard store, schemas, citations, provenance, and FSRS scheduling                  |
| `providers.ts`    | Harness provider wiring (`defaultMcpLaunch`, `listProviders`) for `@corvus/provider-*`         |
| `chat/`           | Threads, auto-titling, turn execution, event normalization                                     |
| `mcp/`            | `corvus mcp` stdio MCP server exposing agent tools                                             |
| `books/`          | Book meta, splitting, block IDs, building, overrides, flags, agent pass, asides, marks         |
| `ingest/`         | PDF ingest job runner (`pdf.ts`) and website-to-book importer (`website.ts`, `site-fetch.ts`)  |
| `study-log.ts`    | Study log entries: validation, dedupe, history and undo, re-checks                             |
| `source-edits.ts` | The agent's file edits: checks, `source_edits` records, diff stats, undo                       |
| `explorers.ts`    | Agent-built interactive explorers: static checks, storage, render reports                      |
| `format.ts`       | Line-numbered output for the `read` tool and CLI                                               |
| `evals/`          | `corvus eval` runner, isolated copies for study log scenarios                                  |
| `http/`           | Thin composition root (`app.ts`), server (`serve.ts`), guard/turns/range, domain route modules |
| `cli.ts`          | Thin `corvus` CLI dispatcher and entrypoint; imports a command's module only when it runs      |
| `cli/`            | CLI command modules (`args`, `notebooks`, `sources`, `chat`, `eval`, `books`, `mcp`, `serve`)  |

Dependencies flow one way: `sources/` and `store/` do not depend on `agent/`,
and `http/`, `cli/`, and `cli.ts` sit at the top.

`corvus serve` guards against crashes (`cli/crash-guard.ts`): a rejected promise
nobody awaited is logged as a bug and the server keeps running; an uncaught
exception is logged, runs the normal shutdown (cancel turns, podcasts and PDF
extraction so their child processes stop, close watchers) and exits 1, forced
after 10 seconds. Other commands, `corvus mcp` included, keep Node's default.

## Sources and refs

Code outside `sources/` addresses content by **ref**, never by absolute path:

```text
<sourceId>:<relative/path>[#L<start>-<end> | #b<blockId>]
sysprog:exercises/chapter05/last-buffered/last.c#L40-72
notes:linking-cheatsheet.md
sysprog-book:ch06/01-disks-and-disk-partitions.md#bf279af
```

The fragment is whatever follows the **last** `#`, and only when it looks like one (`L…`, `b`
plus hex digits, or nothing), so a path may hold `#`: `notes:file #1.md#L2-4`. A file whose name
ends in a fragment look-alike (`odd#L5`) can't be named by a ref and is left out of the index.

```ts
interface Source {
  readonly id: string
  readonly kind: 'git' | 'folder' | 'file' | 'book'
  readonly root: string
  readonly config: SourceConfig
  list(): Promise<Entry[]>
  read(path: string, range?: LineRange): Promise<string>
  version(path: string): Promise<string> // git blob hash or sha256
  changesSince?(opts: { sinceSha?: string; limit?: number }): Promise<Changes>
  latestAdditions?(path: string): Promise<string[]>
  branch?(): Promise<string | null>
  git?(command: string, args?: readonly string[]): Promise<GitCommandResult>
  // Only on a git or folder source the agent may edit:
  writeFile?(path: string, text: string): Promise<void>
  deleteFile?(path: string): Promise<void>
}
```

### Source kinds

- **Git:** local working tree read directly from disk. Versions come from
  `git hash-object` / `git ls-files -s`; history and status come from `git log`
  and `git diff` via `execFile` with argument arrays. The notebook status poll
  (every 10 s while a notebook is open) reads a git source's head, branch and
  uncommitted files from one `git status --porcelain=v2 --branch -z` plus a
  `rev-parse --show-toplevel` check (`readGitWorkingState`), never `git log`.
- **Cloned git:** a git source whose working tree Corvus cloned from a public
  `https://` address into `data/repos/<id>/` (`POST
  /api/notebooks/:id/sources/clone`, or `corvus source add <id> <https-url>`).
  `sources/remote.ts` is the only writer: it clones into a temporary folder
  renamed into place, and pulls with `git pull --ff-only` from the address kept
  in the source's config (`config.remote`: `url`, `pulledAt`, last `error`).
  Addresses with a user name or password, and any scheme but https, are refused,
  and git runs with no credential helper, askpass or terminal prompt, so only
  public repositories work. The server, never the agent, does the network
  work: `corvus serve` pulls every clone once an hour (`remotes.ts`,
  `startRemotePulls`), **Pull** on the Sources page or `POST
  /api/sources/:id/pull` (and `corvus source pull <id>`) pulls one now, and a
  pull that brings commits re-indexes the source. A clone is read-only to the
  agent (its edits would block the fast-forward) and the agent's `git` tool
  still refuses every network command. A pull that cannot fast-forward (the
  remote's history was rewritten) is recorded on the source and leaves the
  clone as it was; removing the source deletes the clone.
- **Folder:** local directory read from disk.
- **File:** uploaded Markdown file copied to `data/uploads/<id>/<name>`. Read
  as a single-file folder source with no file watcher. `sources/uploads.ts` is
  the only writer. An upload and a delete run under the source's lock
  (`source-lock.ts`); an upload that fails removes only the folder and row it
  made, a folder no source owns is left over and replaced, and a delete renames
  the folder aside before removing it.
- **Book:** structured Markdown book stored at `data/books/<id>/`:
  - `book.yaml` — title, author, origin, and per-chapter section metadata
    (printed pages, heading block IDs, anchors).
  - `original/` — byte-exact copies of input chapter files (with sha256) and
    the source PDF when extracted from one.
  - `chNN/` — section Markdown files (`00-front.md` for title/contents/opener,
    `NN-<slug>.md` per `##` heading; chapters without `##` headings stay a
    single section unless split by an agent into paragraph-bounded sections with
    plain labels marked `generated: true` in `book.yaml`, never inserting
    headings into the book text).
  - `assets/chNN/`, `flags/chNN/`, and `pages/` (on-demand rendered PDF page
    cache).

  `corvus book add <id> <folder> --chapter NN` splits chapters and inserts
  `<!-- b:7f3a2c -->` markers above each top-level block. Stripping markers must
  reconstruct the original file byte-for-byte before writing; block IDs are
  checked for uniqueness and figure links must resolve. Block IDs hash
  `(chapter, text, occurrence)` (6 hex digits, extended on collision).
  `--replace` aligns old and new blocks via LCS on text hashes so unchanged
  blocks—and single edited blocks between unchanged neighbors—keep their IDs.
  When sections are added, removed or re-split, section files are renamed, so
  the same pass (`books/carry.ts`) re-keys each old section's study state
  (`section_recalls`, `section_warmups`, `section_opens`, `reading_progress`,
  annotation paths) to the new file holding most of its block IDs, falling back
  to the same slug; the CLI names sections whose state no file holds any more.
  New books are written in one pass (`addBookChapters`); single-chapter updates
  and block fixes use staged renames (`writeBookChapter`, `book.yaml` renamed
  last). Every write to one book (adding chapters, block fixes and their undo,
  section splits) reads `book.yaml` and the chapter text and writes them back,
  so `source-lock.ts` runs them one at a time per book: queued within the
  process, then held as a row in `source_locks`, so a CLI command beside
  `corvus serve` waits too. The holder refreshes the row every 20 s; a row
  whose holder's pid is gone on this machine, or that wasn't refreshed for
  2 min, is taken over.
  Deleting a book (or its notebook) takes the same lock, so it waits for a
  running write, and a write queued behind it finds the book gone. The folder
  is renamed aside before it is removed; a new book whose folder no source
  owns replaces that leftover folder.
  A crash or kill can cut off any of these writes and deletes, leaving
  `.staging-<id>-*`, `.previous-<id>-*` or `.removing-<id>-*` beside the books,
  `.tmp-<uuid>` files inside a book (never listed or indexed), `.removing-*` in
  `uploads/`, and `.cloning-*` or `.removing-*` in `repos/`. `corvus serve`
  removes them in the background when it starts (`leftovers.ts`), each id
  under its source lock, so a write another process has in hand is never
  touched; each folder's own module (`sources/books.ts`, `uploads.ts`,
  `remote.ts`) finds and removes its leftovers. Folders no source owns are left
  alone: after a database restore they may hold books worth keeping.
  A replace moves the old folder to `.previous-<id>-*` before moving the new
  one in; if that second move fails it puts the old folder back, and if the
  book's folder is missing at the next start (a crash between the two moves),
  the tidy puts the newest `.previous-<id>-*` back in place instead of
  removing it, since it is then the book's only copy.
  Only `chNN/*.md`
  files are indexed (all with role `reference`); there is no watcher.
  `sources/books.ts` is the only writer. `#b<id>` refs resolve to the block's
  current line range. Refs stored elsewhere (quiz and card citations, explorer
  and study-log refs, notes, chat) keep the old file name, so in a book a block
  ref whose file is gone or no longer holds the block resolves to the reading
  copy that holds it now, cited chapter first (`resolveBlock` in
  `sources/refs.ts`): `read`, `/api/files` and the CLI read it there,
  `checkCitations` rewrites it to the new file, and the Reader moves a cite to
  the section the server finds it in (`movedBlock.logic.ts`).

### Book metadata and study state

- **Asides (`asides` table):** Corvus-added notes attached to a book block
  (never written into book files). Each has a `scope` (`paragraph`, `section`,
  or `chapter`), `kind` (`explain` or `update`), title, Markdown body, cited
  blocks with stored text hashes, optional outside URLs, optional `explorer_id`,
  and `source_thread_id`. Created via `POST /api/notebooks/:nb/books/:id/asides`,
  the `pin_aside` agent tool, or `corvus aside add <book> <file.yaml>`. All
  refs, block IDs, and notebook ownership are validated before insertion. An
  aside is flagged stale when any cited block changes hash or disappears.
- **Annotations (`annotations` table):** user tags (up to 12, lowercase, without
  `#`) and optional Markdown notes attached to a block (and optional `quote`
  substring). Stores the block's text hash for staleness checks. Served via
  `/api/notebooks/:nb/annotations` and `/api/annotations/:id`.
- **Study notes export:** `GET /api/notebooks/:nb/books/:id/study-notes?tag=&tz=`
  (and `corvus book notes <id> [--tag <t>]`) writes one book's study material as
  Markdown (`books/study-notes.ts`), chapter by chapter in book order: the key
  terms (missed, muddled or checking marks), the learner's notes per section
  (the marked words, or the paragraph when none were marked, then tags, a line
  when the passage changed, the note), and the last recall's outcome and gaps.
  `tag` keeps only notes with that tag and leaves terms and recalls out; notes
  whose passage left the book come last. Sent as `text/markdown` with a
  download file name (`studyNotesFileName`).
- **Study log (`study_log` table):** what the learner struggled with, worked
  out or decided, and where each exercise stands, kept per notebook. See
  [Study log](#study-log).
- **Reading progress (`reading_progress` table):** stored per `(book_id,
  chapter)` with last section, visited sections, per-section scroll offsets, and
  top visible block ID so progress syncs across devices. Updated via
  `PUT /api/notebooks/:nb/books/:id/progress/:chapter`.
- **Section recalls (`section_recalls` table):** one row per free recall of a
  section that the agent checked (`record_recall`: outcome solid / partial /
  shaky, looked back or not, gaps; a whole-chapter recall records one row per
  section). `GET /api/notebooks/:nb/books/:id/recalls`
  returns each recalled section's newest attempt, attempt count and due date
  (shaky 1 day, partial 3, solid 7 doubling per solid in a row, max 60; a solid
  recall after a solid one adds the days since it, up to double, so an early repeat
  doesn't stretch the schedule).
  `book_toc` shows them per section and the digest lists sections due again.
  `GET /api/notebooks/:nb/recalls/due` lists due recalls across the notebook's
  books with book, chapter and section titles (sections a re-added book no
  longer has are skipped) and the next due time, for Daily review.
- **Section warm-ups (`section_warmups` table):** the 1–4 questions the agent
  asked about a section for the learner to guess at before reading it
  (`record_warmup`, after a `Warm-up questions.` message, or once per section
  after `Chapter warm-up questions.`). `GET
  /api/notebooks/:nb/books/:id/warmups` returns each section's newest set; the
  Reader shows them above the text and sends them back with `Warm-up review.`
  after it. Rows go with the book, not the chat.
- **Key terms (`book_terms` table):** a book's glossary, one row per term per
  book (`term_key` folds case, accents and spacing), with a short definition
  and the chapter, file and block that introduce it. The agent saves 1–12 at a
  time with `save_key_terms`, citing each by a block ref in that book (checked
  like other citations); saving a term again replaces its definition and place.
  `GET /api/notebooks/:nb/books/:id/terms` lists them alphabetically and
  `DELETE .../terms/:termId` removes one. The Reader matches terms against the
  rendered text, not by file, so a re-split chapter keeps its marks; the
  stored file isn't carried to new section files, but its block ref follows the
  block (`resolveBlock`). Rows go with the book, not the chat. `book_toc` and
  the book digest read them (`agent/study.ts`), and the Reader puts a section's
  or chapter's terms (by stored file) in its recall-check message. After a
  terms drill or a recall check the agent calls `record_term_results` (knew,
  muddled or missed per term, matched by `term_key`): the row keeps the last
  result (`grasp`), how often it was tested and how often it slipped, how many
  times in a row it was known since its last slip (`known_streak`), and when.
  Saving the term again keeps them. `book_toc` marks each term's last result,
  the digest names the shaky ones, and the web app's Terms tab, term popover,
  drill order and recall checks put them first. A shaky term falls due again a
  set time after its last test (`TERM_RETEST_DAYS`: missed 1 day, muddled 3). A
  term that slipped before and has been known since comes back to check it
  stuck (`TERM_CONFIRM_DAYS`: 7 days after the first knew, 21 after the second)
  and settles once known three times in a row; a term known without ever
  slipping doesn't come back: `GET /api/notebooks/:nb/terms/due` lists the
  due ones across the notebook's books with book and chapter titles (terms whose
  section a re-added book no longer has are skipped) and the next due time, for
  Daily review. Recording a result moves the term on.
- **Reading plans (`reading_plans`, `section_opens` tables):** a book's
  finish-by date (`PUT`/`DELETE /api/notebooks/:nb/books/:id/plan`, or the
  agent's `set_reading_plan`). `saveProgress` stamps the first time each section
  is opened in `section_opens` (the progress route refuses a file that isn't one
  of the chapter's sections). `GET /api/notebooks/:nb/plans?day=&since=`
  (the device's date and when its day began; the server's own day without
  them) spreads the sections not opened yet across the days left, today and
  the finish day included: today's target is
  `ceil((left + opened today) / days left)`, so it doesn't shrink as the
  learner reads, and `next` lists the unopened sections still needed today in
  book order. With more days than sections the plan spreads them out
  (`everyDays` = floor(days / sections)): a section is due when none was first
  opened in the last `everyDays - 1` days, else today's target is 0 and
  `nextReadingDay` says when the next one is due. Past the date, everything
  left is today's. The Reader's chapter
  pages and Daily review show it; the digest has one line per planned book.
- **Study activity (no table of its own):** `GET /api/notebooks/:nb/activity?tz=`
  (`apps/server/src/study-activity.ts`) counts the notebook's study over the
  last 84 days on the learner's days (the zone the browser sends when ICU knows
  it, else the server's): spaced-review ratings (`flashcard_reviews`) and marked
  cards of deck passes and quiz attempts (`attempts`), recall checks
  (`section_recalls`) and first section opens (`section_opens`). It returns one
  entry per day, the streak (days in a row ending today, or yesterday while
  today is empty), the last day studied, and the last 7 days' retention of
  learned cards and quiz answers right. Daily review draws it as the Activity
  grid; the digest's `## Study rhythm` lines give the agent the same last-7-days
  summary (or when the learner last studied) for pacing.
  `GET /api/notebooks/:nb/activity/:date?tz=` (`studyDay`) opens one of those
  days: decks with cards rated, quizzes with each attempt's score, recall checks
  with their outcome and first section opens, with book and section titles read
  from the book (a section the book lost, or a book that can't be read, keeps
  its file and loses its link). A date that isn't a real `YYYY-MM-DD` is 400.
- **The learner's clock for the agent:** web turns send the device's IANA time
  zone (`TurnRequest.timeZone`); the server keeps it only when its own ICU knows
  the zone, puts it in the digest ("Today is ...", plan lines) and passes it to
  `corvus mcp` as `CORVUS_TIME_ZONE`, so `set_reading_plan`, `record_recall`'s
  "on <date>" and `book_toc`'s recall dates use the learner's day
  (`apps/server/src/learner-time.ts`), as do the dates in `list_review_history`
  ("last tried"), `list_study_log` ("resolved") and `read_explorer` ("made"). Without a zone (CLI turns, podcasts)
  they use the machine's clock.

### Agent edits

Git and folder sources are editable by the agent unless their config has
`readOnly: true` (the **Agent edits** switch, `PATCH /api/sources/:id` with
`{ editable }`; `SourceDto.editable`). Books and uploads never are. A writable
source gets `writeFile` / `deleteFile`, which accept only paths `list()` could
return (not ignored by git, inside `include`, outside `.git/` and
`node_modules/`) and call `sources/edits.ts`. Any name a filesystem opens as
`.git` counts as `.git` (`isGitDirName` in `sources/paths.ts`, after git's own
check: `.GIT` on macOS and Windows, `.git.`, `.git::$INDEX_ALLOCATION` and
`git~1` on NTFS, HFS+ invisible code points), for reads as well as writes, so
the agent can't read `.git/config` or write a hook or `core.fsmonitor` there:

- **Path safety:** relative `/` paths without `.`, `..` or empty segments; the
  nearest existing folder must be a real folder inside the root (not reached
  through a symlinked folder), and an existing target must be a regular file,
  never a symlink.
- **Content:** UTF-8 text without NUL bytes, at most `maxFileBytes`. An
  existing file must itself be valid UTF-8: sources are read as UTF-8, so
  rewriting a Latin-1 or Windows-1252 file would turn every accented byte into
  U+FFFD (and undo could not bring them back). The agent is told to have it
  converted first.
- **Writing:** a temporary file (`.corvus-<12 hex>.tmp`) in the same folder,
  then a rename; an existing file keeps its mode, and missing folders are
  created. If a crash leaves the temporary file, folder and git sources never
  list, read, edit or delete it and the watcher ignores it; it's the learner's
  folder, so Corvus doesn't remove it either. Deleting a file (to
  undo one the agent created) also removes the folders it leaves empty.
- **No lost saves:** every write and delete names the text it was based on
  (none for a new file) and is refused with `SourceChangedError` when the file
  on disk no longer holds it. `writeFile` returns the version of the text it
  wrote, so a save landing right after is never mistaken for the edit.

`source-edits.ts` applies a change and records it in `source_edits` (source,
path, thread, text before (null for a new file) and after, the version after,
lines added and removed):

- **Replace (`edit_file`):** `old` must match exactly once, or every match
  with `replace_all`. LF text matches a CRLF file, keeping its endings.
- **Write (`write_file`):** creates a file; replacing an existing one needs
  `overwrite` and a read of the file as it is now: `agent_file_reads` keeps,
  per chat, the version of each git or folder file the agent last read (the
  `read` tool) or wrote (its own edits), and an overwrite is refused (409, read
  it again) when the agent never read the file or its version has moved since
  (a learner's save, an undo, a git command). Kept in the database because the
  tools run in a new MCP process each turn.
- **Undo (`POST /api/source-edits/:id/undo`):** only while the file's version
  still equals the edit's version after, so later changes (another edit, or
  the learner's own) are never lost; undo those first. A created file is
  deleted. Refused while editing is off.
- **One at a time:** edits and undos of the same file wait for each other, so
  parallel tool calls each start from the text the previous one left. A file
  saved elsewhere between the read and the write gets a 409 asking the agent
  to read it again; nothing is written.
- `GET /api/threads/:id/source-edits` lists a thread's edits (no texts);
  `GET /api/source-edits/:id` adds the texts before and after for the diff.

Edits show as uncommitted changes and the watcher re-indexes them. On git
sources, the `git` tool (`sources/git-commands.ts` + `sources/git.ts`) runs
allowlisted local git commands via `execFile`: read-only commands (`status`,
`diff`, `log`, `show`, `blame`, `rev-parse`, `merge-base`, `ls-files`,
`shortlog`, plus read forms of `branch`, `tag`, `stash`, `reflog`) work on any
git source, while local write commands (`add`, `restore`, `commit`, `switch`,
`checkout`, `reset` without `--hard`, `mv`, `rm`, `cherry-pick`, `revert`,
`merge`, plus write forms of `branch`, `tag`, `stash`) require an editable git
source. Remote/network commands (`push`, `pull`, `fetch`, `remote`, …),
interactive flags, destructive flags (`--hard`, `-f`, `-D`, `--output`,
`--no-index`) and flags that read a file from anywhere on disk
(`--pathspec-from-file`, `blame --contents`/`--ignore-revs-file`/`-S`,
`commit`/`merge`/`tag -F`) are blocked. git takes any unambiguous prefix of a
long flag as that flag (`--fil` is `--file`), so the checks count a prefix as the
flag it abbreviates.

Every git process Corvus starts for a source (the `git` tool and Corvus's own
listing, status and diff calls) runs with `-c core.hooksPath=<null device>` and
`-c core.fsmonitor=false`, and `diff`, `log`, `show` and `stash show` get
`--no-ext-diff`. Hooks often run files the agent can edit (husky's tracked
`.husky/`, the config pre-commit and lefthook read, a `core.hooksPath` inside the
working tree), so an edit plus a commit would otherwise run code the agent wrote;
agent commits skip the repo's hooks. The environment drops git's repository
variables (`git rev-parse --local-env-vars`: `GIT_DIR`, `GIT_INDEX_FILE`,
`GIT_CONFIG_COUNT`, …) and `GIT_EXTERNAL_DIFF`, so a Corvus started from a hook
still works in each source's own folder. textconv, filter and merge drivers
still come from the user's own git config. Apart from those, the agent can't
run arbitrary code or shell commands.

### Path safety, filtering, and roles

- Path safety is enforced in `sources/`: resolved paths must stay inside the
  source root and `..` is rejected. A file is served only under the name
  `list()` gives it, because the glob, `.git`, `.gitignore` and data-dir checks
  read the path as written: `./a.md`, `a//b.md` and `a/` are refused, and so is
  any path through a symlink, even one pointing inside the root (`list()` never
  shows symlinks, and following `docs/x -> ../.env` would read an ignored file).
- Files are filtered by `.gitignore`, per-source include/ignore globs, and a
  max file size limit (default 512 KB).
- Git and folder sources never list, read, hash or edit anything inside a
  Corvus data directory (any folder holding `corvus.db`, wherever it sits in
  the tree), or any `corvus.db`, `-wal`, `-shm` or `-journal` file. Opening
  and closing one of those drops the server's SQLite locks, which lets another
  process delete the live WAL and lose writes. Adding a git or folder source
  at or inside a data directory is refused, and the watcher ignores it.
- Agent git write commands are refused while git can see a Corvus data
  directory in the working tree (a tracked or non-ignored `corvus.db*`, or
  anything visible inside the server's own data directory), since they act on
  the whole tree and could stage, commit, stash away or overwrite the live
  database. `git rm --cached` and `git reset` stay allowed so the agent can
  untrack it; `git stash --all` is always refused.
- Role globs map files to `reference`, `work`, or `progress` (first match wins,
  default `work`; books are always `reference`) so search and the agent can
  distinguish study material from user code.
- A git or folder source can carry its own rules in a `.corvus.yml` (or
  `.corvus.yaml`) at its root, so every notebook that adds the repo gets them:

  ```yaml
  ignore: [build/**, "*.log"]
  roles:
    docs/**: reference
    notes/**: progress
  ```

  `sources/manifest.ts` reads it each time the source is opened (a running
  watcher keeps the rules it started with). Its ignore globs add to the
  source's own, and its roles come after the source's own, so the rules set in
  Corvus win. Only the source's own config is stored. A manifest that is
  malformed, has an unknown key or role, is a symlink or is over 64 KB is
  ignored whole; `corvus source add` and the Sources table say why. The file
  itself stays listed and searchable.

## Books from PDFs

PDF extraction lives in `tools/pdf-extract/`, an isolated Python 3.12 `uv`
project using `pypdfium2` (glyphs/fonts) and Docling's Heron ONNX model
(layout). The server invokes it via `execFile` (`uv run --project
tools/pdf-extract pdf-extract …`, overridable via `CORVUS_PDF_EXTRACT`).

- **Extraction (`extract`):** outputs `chapters/`, `assets/`, `extract.json`,
  and `flags.json` (plus 150 dpi PNGs of flagged pages under `flags/`).
  Heuristics derive code fonts, heading styles, body margins, hyphenation,
  printed page numbers, caption-led figure crops, and chapter splits directly
  from the PDF. Verification checks flag glyph-accounting mismatches, grid-based
  code discrepancies, caption/figure issues, heading jumps, page order, inline
  code fonts, table width mismatches, and ambiguous line-end hyphens.
  - Glyph sizes account for text-matrix scaling when PDFs report ~1 pt fonts.
  - Framed text boxes without embedded images become blockquotes rather than
    figure crops.
  - Line-end hyphens are rejoined when the joined word is in the bundled English
    wordlist and the hyphenated form is not; unknown compounds stay flagged.
  - URLs wrapped across lines are rejoined without a space when the URL stops
    on a character that can't end one (`/`, `-`, `?`, …) or the next line
    starts with one that can't start a word (`.org/…`).
  - `outline` also extracts document Title and Author metadata when present.
- **Optional agent pass (`--agent <provider>[:<model>]`):** runs on flagged or
  all pages using any provider implementing `complete()` with image input
  (Claude Code directly; Antigravity and Grok via single ACP `session/prompt` calls
  with MCP tools disabled). `pdf-extract agent-check` validates each returned
  page against `wording.py`: layout may change, but wording may not, markup
  counts must move toward the PDF's, `FIGURE: x0 y0 x1 y1` boxes are cropped
  from the PDF, uncaptioned figure crops may be dropped, and code spacing is
  preserved unless the code grid was flagged. Quota/auth errors abort
  immediately; two consecutive provider errors also abort, preserving accepted
  pages. Accepted and refused edits are logged in `edits.json` and persisted in
  `book_edits`. For long chapters without `##` headings (novels, essays),
  `splitJobChapters` also proposes paragraph split points and plain labels saved
  in `splits.json` and applied on `book add`. Existing headingless chapters can
  be proposed and split on demand via
  `POST /api/notebooks/:nb/books/:id/chapters/:ch/splits/propose` +
  `POST …/splits` or `corvus book split <id> --chapter <NN>`; custom splits keep
  block IDs and survive block fixes and re-extraction.
- **Replay on re-extract:** `book add --replace` replays accepted `book_edits`
  on unchanged extracted pages, then user `book_overrides` where the old text
  still matches (user fixes override agent edits). Passing `--book <id>` to
  `book extract` skips the agent on already-covered pages. Closed flags stay
  closed while their kind and block hash match.
- **In-Reader fixing:** flagged blocks open a side-by-side fix view with the
  PDF page image and line diffs. Users can edit directly, accept the block to
  close flags, or request a single-block redo (`POST …/blocks/:block/ask`,
  validated by `pdf-extract wording-check`). Saving (`POST …/blocks/:block/fix`)
  calls `overrideBlock` to preserve block IDs and asides. A block the PDF broke
  off the paragraph above (across a page break) can be joined into it
  (`joinAbove: true`): the fix replaces both blocks, only page markers and
  anchors may stand between them (they move below the joined block), and the
  joined block keeps the upper block's ID, taking over the lower block's
  asides and annotations. A saved fix can be undone
  (`GET …/books/:id/fixes`, `POST …/fixes/:fix/undo`, `undoOverride`): the
  extracted text comes back (a join comes apart, the upper block keeping its
  ID), the fix stops replaying, and flags it closed reopen where their block
  reads as it did when flagged. Any block with a PDF
  page can also render that page on demand via
  `GET /api/notebooks/:nb/books/:id/pages/:page` (cached under `pages/`).
- **Web ingest flow (`ingest/pdf.ts`):** `POST /api/ingest` accepts a PDF (up to
  100 MB), creates a job under `data/ingest/<job>/` (written only by
  `sources/books.ts`), and proposes chapters via `pdf-extract outline`. Page
  thumbnails (40 dpi) are rendered on demand (`GET /api/ingest/:job/pages/:n`).
  Only one extraction runs at a time per server (concurrent starts return 409).
  Progress lines on stderr are merged into `GET /api/ingest/:job`. `POST …/add`
  commits all chapters via `addBookChapters` and deletes the job. Re-extracting
  a chapter (`POST /api/notebooks/:nb/books/:id/chapters/:ch/reextract`) creates
  a job from the stored PDF in `original/`. On startup, interrupted jobs are
  marked failed and jobs untouched for 7 days are pruned.

## Books from websites

`ingest/website.ts` turns a web page into a book (`POST
/api/notebooks/:nb/sources/website` with `{ id, url, title? }`, synchronous).
Pages are fetched by `ingest/site-fetch.ts` (http/https only, 30 s timeout,
20 MB per page and 5 MB per image counted while the body streams in, at most
400 images, redirects followed by hand up to 10), parsed with `rehype-parse`,
cleaned, and converted with `rehype-remark` + `remark-gfm`. When the typed
address is public, every page, image and redirect hop must resolve to a public
address: loopback, private, CGNAT, link-local, unique-local and multicast
addresses (IPv4-mapped forms too) are refused, and a refused image or linked
page becomes a warning. An import the learner points at a local or private
address themselves may fetch there. The check resolves names before
connecting, so DNS rebinding isn't covered.

- **Chapters:** a page whose content has two or more `<h1>`s is split at them
  (text before the first, if substantial, is a chapter of its own). Otherwise,
  when the page links to two or more pages under its own folder (a split
  book's contents page), each linked page is fetched (4 at a time, up to 99)
  and becomes a chapter; the contents page joins only when it has much text of
  its own. Anything else is one chapter.
- **Cleaning:** content is `<main>`, `[role=main]`, `<article>`, else
  `<body>`. Scripts, styles, `nav`, `footer`, forms, pandoc's title block,
  `#TOC`, section numbers and `Prev | Contents | Next` bars go. Code blocks are
  rebuilt from their text with the language from `language-*` / pandoc
  classes. Simple math becomes text, other TeX inline code.
- **Links and anchors:** ids some link points at (on any page) get `<a id>`
  lines above their block, and so do headings. Links to other pages of the
  book become `#anchor` links; the rest become absolute URLs.
- **Footnotes:** endnotes (`[role=doc-endnotes]`, `.footnotes`) are looked up
  by URL across pages. A note that only repeats the URL of the link before it
  (pandoc's print URLs) is dropped; others become GFM footnotes placed right
  after the citing block, so they stay in its section file.
- **Writing:** chapters (`# Title`, an `> Imported from <url> on <date>.`
  note, then blocks) and images go to a transcription folder under
  `data/ingest/web-*` (`writeTranscriptionFolder`), then `addBookChapters`
  splits, writes and indexes the book with origin `{ kind: website, url }`;
  the folder is removed either way. A heading id that isn't a slug
  (`va_list-functionality`) doesn't name a section file. `book.yaml` records
  each chapter's front-matter `anchors`, so the Reader follows `#anchor` links
  across chapters.

## Index

- **Chunking:** Markdown is chunked by heading (retaining heading paths), code
  by top-level brace blocks, and other text by fixed line windows. Each chunk
  stores `ref`, line range, `version`, and `role`. Boilerplate `## Contents`
  link lists and heading/marker-only chunks are skipped so search matches actual
  prose.
- **Search:** single SQLite FTS5 table using the `trigram` tokenizer with
  `remove_diacritics 1` (supports substring/identifier matching like `st_ino` or
  `utmp`, and `cafe` finds `café`), ranked with `bm25`. Queries are NFC-normalized
  before they are split into terms.
- **Incremental updates:** chokidar watches git and folder sources and re-chunks
  files only when `source.version()` changes. Startup runs a catch-up scan
  against stored versions. The index is derived data and can be rebuilt anytime.

## Agent

Chat turns run through a `ChatProvider` (`@corvus/provider-core/types`) that
streams normalized `ChatEvent` objects (`@corvus/shared/chat`: `text`,
`thinking`, `tool_call`, `tool_result`, `done`, `error`). Provider code is
isolated into workspace packages with injectable `McpLaunch` and zero coupling
to `apps/server`:

- `packages/provider-core` (`@corvus/provider-core`, subpath exports `./types`,
  `./registry`, `./process`, `./jsonrpc`): provider contract, `pickProvider`,
  subprocess/stdio helpers, and generic stdio JSON-RPC 2.0 transport.
- `packages/provider-acp` (`@corvus/provider-acp`, subpath exports
  `./permissions`, `./normalizer`, `./models`, `./session`): shared Agent Client
  Protocol (ACP) permission gating, `session/update` normalization, model/effort
  parsing, and session lifecycles (`acpTurn`, `acpComplete`).
- `packages/provider-claude-code` (`@corvus/provider-claude-code`),
  `packages/provider-codex` (`@corvus/provider-codex`),
  `packages/provider-gemini` (`@corvus/provider-gemini`, on `@corvus/provider-acp`),
  and `packages/provider-grok` (`@corvus/provider-grok`, on `@corvus/provider-acp`):
  the four harness providers, each exporting its factory and options type from
  `"."`.
- `packages/provider-testing` (`@corvus/provider-testing`): fake providers,
  fake-CLI builders, and contract test suites.
- `apps/server/src/providers.ts`: thin wiring module providing
  `defaultMcpLaunch(dataDir)` and `listProviders(opts)` for the server and CLI.

- **Harness providers:** spawn installed agent CLIs headless (Claude Code,
  Codex, Antigravity, Grok) in a scratch directory with built-in edit/shell tools
  disabled. The CLI connects to `corvus mcp` for tools and receives the system
  prompt and workspace digest via prompt flags. Each keeps its CLI's own tools
  off, because a sandbox alone doesn't stop reads: Claude Code and Grok pass
  `--tools ''`; Codex's read-only sandbox runs read-only commands with no
  approval and can read the whole disk, so `codex app-server` gets
  `-c features.shell_tool=false`, `features.unified_exec`, `features.view_image`
  and `features.web_search_request` off and `web_search="disabled"`, and a turn
  in which Codex still starts a `commandExecution`, `fileChange`, `webSearch` or
  `imageView` item is interrupted and fails with a plain message. Codex would also
  load the MCP servers in the user's own `$CODEX_HOME/config.toml` (default
  `~/.codex`), and runs some of their tools with no approval request, so each
  Codex process (turns and the model probe) gets `-c mcp_servers.<name>.enabled=false`
  for every server that file defines other than `corvus`, and an `mcpToolCall`
  from any other server fails the turn the same way. Claude Code passes
  `--strict-mcp-config` and `--setting-sources ''` for the same reason. Claude Code runs with
  `--include-partial-messages` so text streams incrementally and long tool
  inputs emit `tool_input` progress events (not persisted).
- **Reasoning (`thinking` events):**
  - Claude Code uses `--thinking-display summarized` (returns reasoning
    summaries; redacted blocks emit nothing).
  - Grok and Antigravity map ACP `agent_thought_chunk` updates.
  - Codex requests `summary: 'auto'` on `turn/start` and maps
    `item/reasoning/summaryTextDelta`.
  - Providers/models without reasoning emit no `thinking` events.
- **Event enrichment (`chat/turn.ts`, `chat/events.ts`):** stamps `at` (current
  answer text length) on `thinking` and `tool_call` events, `startedAt` on tool
  calls, and `durationMs` on tool results and thinking segments. Active turn
  backlogs merge adjacent text/thinking deltas for late-attaching SSE clients.
- **Persistence (`messages.events_json`):** stores tool calls/results, merged
  thinking segments (capped at 20 KB each), and the terminal `done` event with
  total duration (and, for a stopped or failed turn, its error capped at 1,000
  characters). Reasoning is excluded from message text and chat history. A
  stopped or failed turn is saved when it wrote text or called a tool, so its
  edits stay undoable from the chat; the web app reads the saved `done` to show
  Stopped / Failed and Try again after a reload. A turn that did neither leaves
  the question unanswered.
- **Turn drafts (`chat/drafts.ts`, table `turn_drafts`):** while a turn runs,
  what it has streamed (text and the events above) is written at most once a
  second to a draft owned by the process running it (token, host, pid,
  heartbeat every 20 s). The saved answer replaces the draft in one
  transaction. A draft whose process is gone (pid not alive on this host, or no
  heartbeat for 2 minutes) becomes a stopped answer, `done` interrupted with
  "Corvus closed before this answer finished.", dated when the draft was last
  written: `corvus serve` does this on start and every minute, and a new turn
  does it for its chat first. So a crash, OOM kill or power loss mid-turn keeps
  the text and tool calls (and their Undo) instead of losing the answer.
- **Retry and answer versions (`TurnRequest.retry`):** answers the thread's last
  question again instead of storing a new user message: one left without an
  answer, or one already answered (Regenerate). A regenerated answer is stored
  right after the earlier ones, so consecutive assistant messages are versions
  of one answer; only the latest goes into history, and regenerating clears the
  provider session that holds the earlier answer. No schema change.

```ts
interface ChatProvider {
  readonly id: string // 'claude-code' | 'codex' | 'gemini' | 'grok'
  readonly label: string
  listModels(opts?: { probe?: boolean }): Promise<readonly ModelOption[]>
  fastModeUnavailable?(): Promise<string | null>
  detect(): Promise<Detection>
  turn(input: TurnInput): AsyncIterable<ChatEvent>
  complete?(input: CompleteInput): Promise<CompleteResult>
}
```

### Tools (`agent/tools.ts`)

Defined once and served over stdio by `corvus mcp`. `edit_file`, `write_file`,
and write forms of `git` act on editable sources ([Agent edits](#agent-edits));
save, pin and log tools write only to Corvus's SQLite database; the rest are
read-only. The harnesses' own edit and shell tools stay disabled.

| Tool                                                | Purpose                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `sources()`                                         | List registered sources, roles, and book reading state           |
| `search(query, roles?, sources?, limit?)`           | Ranked FTS5 chunks with refs and snippets                        |
| `read(ref)`                                         | Live file content, line-numbered and size-capped                 |
| `list(ref)`                                         | Directory entries                                                |
| `recent_changes(source?, since?)`                   | Recent git commits (subjects + file stats) and uncommitted files |
| `git(source, command, args?)`                       | Run allowlisted local git commands (writes need editable source) |
| `save_quiz`, `save_flashcards`                      | Validate citations and store a quiz or flashcard deck            |
| `rework_flashcard(deck, card, …, add?)`             | Rewrite one card in place; split-off cards go at the end         |
| `add_flashcards(book, cards)`                       | Add cards to the learner's own deck for a book                   |
| `render_explorer`                                   | Validate, store, and await render confirmation for an explorer   |
| `read_explorer(id, include_html?)`                  | An explorer's caption, cites, pins and the learner's saved state |
| `pin_aside`                                         | Pin a note (and optional explorer) onto a book block             |
| `book_toc(source, chapter?)`                        | Chapter list, or a chapter's sections with refs, marks and cards |
| `list_annotations(source?, tag?, chapter?, limit?)` | User tags and notes with block refs                              |
| `list_study_log(filters?)`                          | Study log entries filtered by place, kind, status or re-check    |
| `log_study(entries)`                                | Create or update 1–10 study log entries in one transaction       |
| `list_review_history(artifact?, limit?)`            | Quiz questions and cards the learner missed, latest misses first |
| `edit_file(ref, old, new, replace_all?)`            | Replace exact text in a file of an editable source               |
| `write_file(ref, content, overwrite?)`              | Create a file (or replace one with `overwrite`)                  |

`corvus mcp` runs a catch-up index and starts watchers on startup so CLI
sessions see live workspace state. Every agent turn spawns it, so it loads only the MCP server
(no web server, providers or book ingest; `cli-startup.test.ts` checks), and the CLI turns on
Node's on-disk compile cache (`NODE_DISABLE_COMPILE_CACHE=1` turns it off).

### Prompt context

- **Workspace digest:** built in code at thread start (no LLM call). Includes
  commits since `last_seen_sha`, uncommitted files, newest `progress` files, and
  a compact book summary (`agent/study.ts`: title, author, chapter/section
  counts, last-read position, tag counts), and a `## Study log` section
  (`agent/study-log.ts`: counts by kind and status, then up to 8 open
  misconceptions and unfinished exercises with their ids, those in each book's
  last-read chapter first), and a `## Review` section
  (`agent/review-history.ts`: quiz and deck counts, cards in the due queue, and
  how many items were missed on the latest try).
- **Reading context:** turns from the Reader companion include
  `{bookId, chapter, section?, block?}`, prepended as a
  `[Currently reading in the Reader…]` header for that turn only (not stored in
  the user message). The header ends with up to 5 study log entries for that
  chapter.
- **Review context (`agent/review.ts`):** turns from the Review companion include
  `{artifactId, item?, answer?, revealed?, typed?, choicesHidden?, confidence?}`, prepended as a
  `[Currently in Review…]` header containing only what is visible on screen
  (hiding answers/backs until checked or revealed); `typed` is what the learner
  wrote before turning a flashcard or before a quiz question's choices showed,
  clipped to 2000 characters, and `choicesHidden` (quiz Answer before choices)
  leaves the choices out of the header too. `confidence` (sure, unsure, guess) on
  a checked quiz answer is named beside it, with a note for a confident miss
  (sure but wrong) or a lucky guess (right but a guess).
- **Continuity:** Corvus owns threads and messages in SQLite; a provider's
  session ID is stored on the thread only as a resume hint.

## Built explorers

The agent can build interactive HTML/JS views inline via
`render_explorer(title, caption, html, cites?, replaces?)`.

- **Static validation (`explorers.ts`):** enforces `html <= 64 KB`; forbids
  `<script src>`, external stylesheets, network URLs, non-kit imports, and
  viewport-height (`vh`) units; validates `cites` and records provenance; checks
  that `replaces` points to an explorer in the same thread. Validation failures
  return an error without storing anything.
- **Storage & API:** stored in `explorers` (HTML, caption, cites, provenance,
  kit version, `replaces`, saved state, first render report). Endpoints:
  `GET /api/explorers/:id`, `PUT /api/explorers/:id/state` (<= 16 KB),
  `DELETE /api/explorers/:id`, and `GET /api/notebooks/:nb/explorers` (excludes
  failed/replaced explorers unless pinned by an aside).
- **Questions about an explorer (`agent/explorer-view.ts`):** `read_explorer`
  shows one explorer of the notebook: where and when it was made, its render
  status, any newer version that replaced it, caption, cites, Reader pins, and
  the learner's saved state (control positions), with the html only on request.
  The web app's **Ask about this** flushes pending state and sends
  `About explorer \`<id>\` (<title>):` ahead of the question; the prompt has the
  agent read the explorer first and answer at those settings.
- **Self-repair loop:** web turns set `CORVUS_VIEWER=web` and
  `CORVUS_TURN_STARTED_AT` (and `CORVUS_TIME_ZONE`, above) for `corvus mcp` and track `toolCallId -> sha256(html)`.
  The browser mounts the iframe as soon as `tool_call` arrives and posts
  `{toolCallId, status, errors}` to `POST /api/threads/:id/explorer-reports`
  (accepted only while the turn is active). `render_explorer` polls for up to
  10 s (every 150 ms) and returns `ok`, line-mapped errors so the agent can fix
  them, or an unconfirmed notice. After two failed renders in one turn, it stops
  and instructs the agent to answer in text.
- **Kit (`/kit/<version>/`):** served with CORS enabled on that path only.
  Includes `three` (plus addons), `d3`, Observable Plot, KaTeX, bundled fonts,
  and versioned `corvus.css` (`apps/web/kit/v1..v3/`). Defined in
  `@corvus/shared/kit` and bundled into `apps/web/public/kit/` with
  `manifest.json` by `apps/web/scripts/build-kit.mjs`. Stored explorers stay
  pinned to the kit version they were built against.
- **Sandboxing & layout (`features/explorer/ExplorerFrame.tsx`):** rendered in
  `<iframe sandbox="allow-scripts" srcdoc>` (no `allow-same-origin`). `wrap()`
  in `@corvus/client/explorer-frame` injects a strict CSP (`default-src 'none'`,
  kit-only scripts/styles/fonts, `connect-src 'none'`), import map, live theme
  tokens, and a bootstrap script. `Origin: null` writes are rejected by
  `http/guard.ts`.
  - Frames never scroll internally (`html { overflow: hidden }`): the bootstrap
    auto-resizes up to `MAX_FRAME_HEIGHT` (2000px) and suppresses non-zoom wheel
    events so chat scrolling works smoothly.
  - Bridge messages use JSON-RPC 2.0 notifications over `postMessage`, verified
    against the frame's window (`ui/notifications/size-changed`,
    `ui/notifications/initialized`, `ui/notifications/host-context-changed`,
    `ui/message` for `corvus.ask`, plus `corvus/error`, `corvus/ready`,
    `corvus/state`, and `corvus/context-lost`).
  - On `webglcontextlost` (e.g., Chromium's 16-context limit), the host pauses
    the frame behind a manual reload prompt to avoid eviction loops.

## Generators

Quizzes and flashcards use the same pipeline:

```text
scope ─▶ gather context ─▶ structured output (zod) ─▶ validate ─▶ store + provenance
```

- **Scope:** `{ refs?: string[]; changesSince?: string; query?: string }`.
- **Execution:** generation runs inside a normal chat turn (no separate
  endpoint or queue). The agent reads sources with read-only tools and calls
  `save_quiz` or `save_flashcards`. Every citation is checked against live files
  before anything is stored.
- **Provenance:** each artifact records `(source, path, version)` for every
  cited file at save time. The artifacts API compares these against current live
  versions to flag stale files.
- **Study log re-checks:** a quiz question or card may carry `studyLogIds`
  (1–4 entry ids), checked against the artifact's notebook before saving. The
  prompt has the agent call `list_study_log` for the scope and aim items at open
  misconceptions and at resolved ones due a re-check (`due_recheck`: resolved 7+
  days ago). A re-check is done once an item tagged with the entry is answered
  right (a quiz answer matching `answer`, a card rated 1) in an attempt made
  after `resolved_at`.
- **Review history:** `list_review_history` (`agent/review-history.ts`) scores
  each quiz question from recorded attempts on the current revision, and each
  card from practice-pass ratings plus its spaced-review ratings in
  `flashcard_reviews` (Again counts as a miss). Cards rated before that log
  existed fall back to FSRS `lapses` and state (`review` recalled, `relearning`
  forgotten). Items missed on their
  latest try come first, then by miss count and rate. Quiz questions right on
  their latest try but marked as a guess are listed after them, and a line sums
  up how sure, unsure and guessed answers turned out (`attempts.confidence_json`),
  counting confident misses. A miss or lucky guess also shows what the learner
  wrote before the choices (`attempts.typed_json`), which the prompt has the agent
  work from. The prompt has the agent
  use it for "what am I weak at" requests and to aim new quizzes at missed ideas.
- **Deck progress (`artifacts/deck-stats.ts`, `GET /api/artifacts/:id/progress`):**
  cards by stage (new; learning and relearning; young, a review interval under
  21 days; mature, 21 days or more), the studied cards due within 7 days, and
  true retention over the last 30 days: ratings in `flashcard_reviews` whose
  `prior_json` state was review, and how many weren't Again. A card's first
  ratings and learning steps don't count. The deck cover shows it and
  `list_review_history` prints a line per studied deck (the review digest adds
  overall retention).
- **Reworking a card (`artifacts/rework.ts`):** a card forgotten 3+ times shows
  "Rework with Corvus" in the Slipped list, which asks the agent to work out
  with the learner why it doesn't stick and then call `rework_flashcard`. The
  card is rewritten at the same index, so its `flashcard_schedule` row,
  `flashcard_reviews` and practice attempts still line up; its `lapses` restart
  at 0 and the schedule's `updated_at` moves to the rework. Cards split off it
  are appended as new cards and bump the deck's revision. A rating can be
  undone only while the schedule's `updated_at` still equals its
  `reviewed_at`, so a rating from before a rework stays.
- **Cards on a passage (`artifacts/passage-cards.ts`,
  `GET /api/notebooks/:nb/books/:id/cards`):** every card in the notebook's decks
  that cites the book, once per paragraph it cites: a block ref by its id (blocks
  a re-added book lost are left out), a line ref by the block its first line falls
  in, as an aside pinned there would hang. Each carries its deck, index, front,
  back and schedule (new cards have no due time). The Reader folds them under
  their paragraphs; the query key sits under the due queues, so ratings, undo
  and turn ends refresh it.
  `cardsPerFile` (`@corvus/shared/artifacts`) counts each card once per section
  file for the contents page's per-section counts and coverage line, and for
  `book_toc` ("2 cards (1 due)" per section, "cards on 1/2" per chapter, and a
  line naming whether the chapter's sections all, partly or never have cards),
  so the agent can aim `add_flashcards` at sections with none.
- **Missed questions to cards (`artifacts/missed-cards.ts`):** quiz results'
  "Add N to flashcards" (`POST /api/artifacts/:id/missed-cards`) turns each
  missed question into a card (front: the question, plus its choices when it
  points at them, as in "of the following" or "NOT"; back: the answer in bold
  and the explanation; same citations and study-log ids) in one deck per quiz,
  "Missed: <quiz title>", made on first use with the quiz's scope and model.
  Later misses are appended with `updateArtifact`, so existing cards keep their
  schedules, and the deck's provenance takes the quiz's file versions.
  `quiz_missed_cards` links (quiz, revision, question) to the deck, so a
  question isn't added twice; a question whose card front is already in the
  deck (a regenerated quiz) is linked without a new card. Deleting the deck
  starts over; deleting the quiz keeps the deck. `GET` on the same path says
  which questions of the quiz's current revision are in the deck.
- **Cards made while reading (`artifacts/book-cards.ts`):** the agent tool
  `add_flashcards` (after the Reader's Card action, or when the learner asks to
  keep something from a book) appends 1 to 5 cards to the learner's own deck for
  that book in the notebook, "<book title>: my cards". Every card must cite the
  book, and citations are checked like `save_flashcards`. `book_card_decks`
  records each such deck with a number; the newest takes new cards (appended
  with `updateArtifact`, so existing cards keep their schedules) until a batch
  would pass 40 cards, then the next number starts "<book title>: my cards 2".
  A card whose front any of the book's decks already asks is skipped. Deleting a
  deck drops its row; deleting the book drops the rows and keeps the decks.

## Study log

One row per thing worth carrying into a later session: a **misconception**
(`open` → `resolved`, or reopened), an **insight**, an **exercise** (`todo`,
`in_progress`, `done`, `skipped`) or a scope or approach **decision**. Insights
and decisions have no status; the table's CHECK enforces the pairing.

- **Place:** optional `source_id`, `chapter` (normalized to `chNN`, or taken
  from the first ref), `exercise` (e.g. `5.2`), and up to 8 refs, checked like
  generator citations. Filtering by source matches `source_id` or any ref in it.
- **Updates in place:** writes change the row and append to `history_json` (the
  last 15 changes: `{at, status, note?, threadId?, prev?}`, where `prev` holds
  the fields the change replaced). Undo restores `prev`; undoing a creation
  deletes the row. Writes report `created`, `updated`, `resolved`, `reopened` or
  `unchanged` per entry.
- **Agent writes (`log_study`):** every entry is validated before any is
  written. Misconceptions and insights need at least one ref. New entries that
  look like existing ones are refused (exercises by chapter and number, others
  by title-word overlap) unless `allow_duplicate` is set, so the agent updates
  the match instead. The prompt limits logging to what will help a later
  session: misconceptions once the correct idea is established, exercise status
  changes, and decisions with a reason.
- **REST:** `GET|POST /api/notebooks/:nb/study-log` (filters `source`,
  `chapter`, `kind`, `status`, `q`, `dueRecheck`), `PATCH|DELETE
  /api/study-log/:id`, and `POST /api/study-log/:id/undo`. Learner edits skip
  the ref requirement and the duplicate check.
- **Evals:** `corvus eval` runs any set with `studyLog` checks on a copy of the
  database in a temporary directory (the MCP server opens the copy) and removes
  it afterwards, so evals never write to a real notebook's log. See
  [evals](../evals/README.md).

## Notebooks

Each notebook is an isolated workspace with its own sources, threads, artifacts,
explorers, annotations, asides, and study log. Source IDs remain globally unique so any ref
unambiguously identifies a file. `createToolContext(db, notebookId)` scopes all
agent tools, digests, and searches to one notebook (`CORVUS_NOTEBOOK_ID` is
passed to `corvus mcp`).

Notebook-scoped routes live under `/api/notebooks/:id/`; single-item routes stay
top-level by item ID. The CLI resolves the notebook from `--notebook`,
`CORVUS_NOTEBOOK`, or the sole existing notebook.

Deleting stops the work still running for what it removes before any row or
folder goes: deleting a chat aborts its turn and waits for it to end (the stopped
answer is saved, then removed with the chat), and deleting a notebook does that
for each of its chats and cancels its podcasts, waiting for the one generating so
no audio is written into the removed folder. The wait for a turn is capped at
10 s for a provider that ignores the abort; a turn that outlives its chat saves
nothing. Cancelling a podcast waits only for that podcast's run, not the queue.

### Notebook home

The empty chat opens on a notebook home (see [chat](ui/chat.md#notebook-home)),
backed by three pieces of server state:

- **Cover (`notebooks/cover.ts`):** one optional PNG, JPEG or WebP (≤ 5 MB,
  sniffed from its bytes) per notebook at `<data dir>/notebooks/<id>/cover.<ext>`,
  never in a source. `POST|GET|DELETE /api/notebooks/:id/cover`; the image is the
  raw request body. `NotebookDto.coverUrl` carries a `?v=<version>` that changes
  with each upload, so the image is served `immutable`. Deleting a notebook
  removes its folder.
- **Overview (`notebooks/overview.ts`):** 3–4 plain sentences with key terms in
  `**bold**`, written by one tool-free `complete()` call from a server-built
  digest (a book's title, author and outline; a repo or folder's README start,
  top level and recent commit subjects; an upload's opening), a few KB per
  source. It is written with the notebook's resolved default model when that
  provider has `complete()`, else the first available one that does; with none,
  `available` is false and the home leaves it out. Its `basis` is the sorted
  source ids plus each book's `book.yaml` version, deliberately not repo file
  versions, so routine commits never rewrite it. `GET /api/notebooks/:id/overview`
  returns `{text, writing, stale, available}` and starts at most one background
  write per notebook when the overview is missing or stale (a failed write waits
  5 minutes before retrying the same basis); `POST …/overview/refresh` rewrites
  it on demand.
- **Pick-up rows (`notebooks/home.ts`):** `GET /api/notebooks/:id/home` returns
  at most four rows, empty kinds left out: **continue** (latest
  `reading_progress`: `Continue: Ch. 6 §9 The statx() System Call`, with
  sections opened), **tagged** (passages tagged `confused`, `question` or
  `revisit`, the most used tag, with the book holding most of them),
  **studyLog** (open misconceptions and exercises in progress, with the latest
  entry's title), **repo**
  (git sources with uncommitted work or commits in the last 7 days, up to two),
  and **review** (a quiz or deck last taken over 3 days ago, else the newest
  never taken, else one whose cited files changed). Each row brings a suggested
  prompt (`Quiz me on §9 …`, `Explain my #confused passages`, `Walk me through
  my changes in sysprog`, `Review my open misconceptions`; a repo whose newest commit is under a
  day old offers `Quiz me on my commit "…" in sysprog` instead); the web app fills the chips up to four with the
  source-kind prompts from `features/chat/empty.logic.ts`.

## Data model

SQLite via built-in `node:sqlite` (no native addon), managed by numbered SQL
migrations in `apps/server/src/store/migrations/`. Pending migrations apply in one
transaction and set `PRAGMA user_version`. A database whose version is newer than
the latest migration (a newer Corvus opened it) is refused, unchanged. The upgrade
takes the write lock (`BEGIN IMMEDIATE`) before it reads the version, so when several
processes open one database at once (`corvus serve`, the agents' `corvus mcp`, a CLI
command) one upgrades it and the others wait, then find nothing to do. Before the first
pending migration runs on an existing database, a copy of it as it was is saved
(`VACUUM INTO`, from a second connection while the lock is held) at
`<data dir>/backups/corvus-v<old version>-<time>.db`; the newest three are kept, and if
the copy can't be written the database isn't upgraded. `corvus db backup [--to <file>]`
saves a copy on demand (also `VACUUM INTO`, safe while Corvus runs; named `…-manual.db`, never
pruned), and `corvus db backups` lists the copies, newest first, with schema version and size.
`corvus db restore <copy> --yes` puts one back: it refuses a file that isn't a whole Corvus
database (SQLite's `quick_check`, a `notebooks` table, a schema version) or comes from a newer
Corvus, and refuses while any other process has the database open (switching it out of WAL needs
every other connection closed, so `corvus serve` and agents' `corvus mcp` must be stopped). It saves
the current database to `…-before-restore.db` first (or moves an unreadable one aside whole, journal
files included), then copies the backup in through SQLite's backup API rather than over the file.
An older copy is upgraded on the next start. Books, uploads and clones in the data directory aren't
in the database and are left as they are. The `db` commands run before the CLI opens its own
connection. Migrations are append-only: each merged file is listed in `apps/server/src/store/migrations.sha256`,
and a test fails when a listed file changes or a new one isn't listed.
SQLite doesn't index the child side of a foreign key, so every foreign key needs an
index whose leading columns are its columns (`store/indexes.test.ts` fails otherwise);
the same test fills a notebook with a row in every learner table, runs every API route
(writes with a body that reaches the handler, a turn through a fake provider) and every
agent tool against it, and fails when a query does a full scan of a table that grows with
use (messages, explorers, study_log, …), aggregates over a join of two such tables (the
latest message of every chat is a correlated `MAX` per chat, which reads one index entry,
not a `GROUP BY` over every message), or a route or tool isn't in the fixture.

```text
notebooks         id, name, created_at, default_model_json, cover_file, cover_version
notebook_overviews notebook_id, text, basis, provider, model, created_at
settings          key, value_json (defaultModel, showThinking)
sources           id, notebook_id, kind, root_path, config_json, last_indexed_at
chunks            id, source_id, path, start_line, end_line, version, role, heading, text
chunks_fts        FTS5(text, path, heading) over chunks, tokenize = trigram remove_diacritics 1
threads           id, notebook_id, title, created_at, last_seen_sha, last_seen_json,
                  provider, provider_session, model, effort, fast_mode
messages          id, thread_id, role, content, tool_calls_json, events_json,
                  model, effort, fast_mode, created_at
artifacts         id, notebook_id, kind, title, scope_json, payload_json, model,
                  created_at, updated_at, revision, thread_id
provenance        artifact_id, source_id, path, version
attempts          id, artifact_id, answers_json, confidence_json (quiz only,
                  null when nothing was rated), typed_json (quiz only, written
                  answers trimmed to 2000 characters, null when nothing was
                  written), score, created_at, artifact_revision
flashcard_schedule
                  artifact_id, card_index, state (0–3), due_at, stability,
                  difficulty, scheduled_days, learning_steps, reps, lapses,
                  last_review_at, updated_at; PK (artifact_id, card_index)
flashcard_reviews id, artifact_id, card_index, rating, reviewed_at, prior_json
                  (the schedule row before the rating, NULL if new; undo
                  restores the newest row of a card)
quiz_missed_cards quiz_id, quiz_revision, question_index, deck_id, created_at
                  (missed quiz questions turned into cards; one deck per quiz)
book_card_decks   deck_id, notebook_id, book_id, number, created_at (the
                  learner's own decks of cards made while reading a book)
asides            id, notebook_id, book_id, block_id, scope, kind, title, body,
                  cites_json, outside_json, explorer_id, source_thread_id,
                  created_at, created_by
annotations       id, notebook_id, source_id, path, block_id, block_hash, quote,
                  tags_json, note, created_at, updated_at
reading_progress  notebook_id, book_id, chapter, section, block_id, scroll_json,
                  visited_json, updated_at; PK (book_id, chapter)
section_recalls   id, notebook_id, book_id, chapter, file, outcome
                  (solid | partial | shaky), peeked, gaps, thread_id, recalled_at
section_warmups   id, notebook_id, book_id, chapter, file, questions (JSON),
                  thread_id, created_at
book_terms        id, notebook_id, book_id, term, term_key, definition, chapter,
                  file, block, thread_id, created_at, updated_at, grasp
                  (knew | muddled | missed | null), tested_count,
                  slipped_count, known_streak, tested_at;
                  UNIQUE (book_id, term_key)
reading_plans     book_id (PK), notebook_id, finish_by (YYYY-MM-DD),
                  created_at, updated_at
section_opens     book_id, file, notebook_id, opened_at; PK (book_id, file)
book_flags        id, book_id, chapter, block_id, block_hash, kind, reason,
                  pdf_page, image, status (open | accepted | fixed),
                  created_at, resolved_at
book_overrides    id, book_id, chapter, block_id, pdf_page, old_text, new_text,
                  created_at
book_edits        id, book_id, chapter, pdf_page, provider, model,
                  status (accepted | refused), reason, old_text, new_text, created_at
explorers         id, notebook_id, thread_id, html_sha256, title, caption, html,
                  cites_json, provenance_json, kit_version, replaces, state_json,
                  report_json, model, created_at
study_log         id, notebook_id, kind (misconception | insight | exercise |
                  decision), title, body, status, source_id, chapter, exercise,
                  refs_json, history_json, thread_id, resolved_at, created_at,
                  updated_at
podcasts          id, notebook_id, thread_id, title, status, stage_detail,
                  progress_done, progress_total, scope_json, options_json,
                  script_json, provenance_json, audio_file, duration_sec,
                  bytes, model, tts_model, error, created_at, updated_at,
                  completed_at
```

PDF ingest jobs live on disk under `<data dir>/ingest/<job>/job.json` rather
than in SQLite, written only by `sources/books.ts`. Notebook cover images and
podcast audio (`podcasts/<id>/audio.mp3`) live under `<data dir>/notebooks/<id>/`.

## Web

React 19 + Vite SPA in `apps/web`, served by `apps/server` in production and
sharing API DTOs via domain subpaths of `@corvus/shared`
(`packages/shared/src/*.ts`, no root barrel) and pure DOM-free client logic via
`@corvus/client` (`packages/client/src/*.ts`: `./sse`, `./query-keys`, `./turn`,
`./thinking`, `./explorer-frame`, `./refs`, `./artifacts`, `./models`). See
[ui.md](ui.md) for layout and view specifications.

### Folders (`apps/web/src/`)

- `routes/` — TanStack Router file-based routes (`routeTree.gen.ts` generated by
  `@tanstack/router-plugin`, lazy-loaded). Hash history: `#/`,
  `#/n/:id/chat/:thread`, `#/n/:id/review/:artifact`,
  `#/n/:id/podcast/:podcastId`,
  `#/n/:id/read/:book/:chapter/:section[/:block | /Lx-y]`, `#/n/:id/sources`,
  `#/n/:id/books/new/:job`. Legacy pre-notebook URLs redirect into `default`.
- `app/` — `App.tsx`, `router.tsx`, `NotebookShell.tsx`, `Shell.tsx`, `Rail.tsx`,
  `TopBar.tsx`, `DialogHost.tsx`, `ConfirmHost.tsx`, `queryClient.ts`,
  `breakpoints.ts`, and global shortcuts (`useShortcuts.ts`,
  `shortcuts.logic.ts`).
- `api/` — `http.ts` (shared transport primitives) and fetchers + TanStack Query
  hooks per resource (`annotations`, `artifacts`, `books`, `explorers`, `files`,
  `home`, `ingest`, `notebooks`, `podcasts`, `search`, `settings`,
  `sourceEdits`, `sources`, `status`, `studyLog`, `threads`); SSE parsing and
  query keys live in `@corvus/client/sse` and `@corvus/client/query-keys`.
- `state/` — Zustand stores (`layout`, `dialogs`, `confirm`, `draft`, `asides`,
  `flags`, `companion`, `studyLog`) plus `route.ts` (typed router adapter).
- `features/` — domain folders (`chat`, `explorer`, `files`, `home`, `library`,
  `palette`, `pdf`, `reader`, `review`, `settings`, `sources`, `studyLog`,
  `threads`) with
  co-located CSS and pure `*.logic.ts` modules.
- `components/ui/` — shadcn/ui (`base-nova` on `@base-ui/react`) primitives
  using `cn` from the `cn` package.
- `components/ai-elements/` — AI Elements chat components (`conversation`,
  `message`, `prompt-input`, `shimmer`, `suggestion`, `tool`) adapted to Base
  UI and `ChatEvent`.
- `ui/` — Corvus shared UI components (`Markdown`, `HighlightedCode`, `Hint`,
  `StateLine`, `ConfirmDialog`, `ChoiceGroup`).
- `styles/` — `globals.css` (Tailwind CSS v4 + shadcn theme bridge) and base
  stylesheets (`tokens.css`, `base.css`, `primitives.css`, `markdown.css`,
  `syntax.css`).
- `lib/` — web utilities (`clipboard`, `highlight`, `legacyModelPrefs`, `mdx`,
  `resize`, `storage`, `study`, `theme`, `time`).
- `test/` — browser test setup and typed fake `fetch` router (`fakeApi.ts`).

### Data, state, and styles

- Server state flows through TanStack Query 5 (`networkMode: 'always'`,
  `retry: false`, `refetchOnWindowFocus: false` except status/threads; polling
  pauses in hidden tabs). Study data that changes with the clock refreshes itself
  (`lib/dueRefresh.ts`): due queues, due recalls, the artifact list and passage cards
  refetch just after their earliest next due time (hidden tabs too; at most 6 hours
  apart, a minute when that time has already passed on this device), and reading
  plans are keyed on the device's day (`useLocalDay`, which turns at local midnight
  and checks again when the tab is shown or focused).
- Streaming turns use a pure reducer (`@corvus/client/turn`) wrapped by
  `useTurn.ts`, updating the thread cache (`staleTime: Infinity`) and detaching
  without aborting the server turn when switching threads.
- The companion panel embeds the same `ChatView` with thread selection controlled
  by `state/companion.ts` and `features/reader/companion.logic.ts`.
- CSS layers are ordered `@layer tokens, theme, base, primitives, features,
  components, utilities;` (`prefers-reduced-motion` stays unlayered). Tailwind's
  type scale is mapped to Corvus's `--text-*` tokens in `globals.css`. Layout
  defaults that consumers override (`.dialog-content`, `.radio-group`) stay in
  `primitives` so utilities can override them. Z-index layers: dialogs 50–60,
  confirmations 65, menus/popovers 70, tooltips 80.

### Tests

- `apps/web/vitest.config.ts` defines three projects:
  - `unit` (Node): `*.test.ts` and `*.logic.test.ts`
  - `browser` (Playwright Chromium): `*.browser.test.tsx` against `fakeApi.ts`
  - `browser-firefox` (Playwright Firefox): explorer suites (scroll, lifecycle,
    kit CSS, context loss; Chromium's 16-context test is skipped)
- `packages/testing` (`@corvus/testing`) provides shared dev helpers: `/server`
  (`tempDir`, `git`, `commitAll`, `writeFakeCli`, `collect`) and `/web`
  (`waitFor`, `sleep`).
- `packages/provider-testing` (`@corvus/provider-testing`) provides provider
  test infrastructure: `/fake` (`TEST_MCP`, `createFakeProvider`), `/process`
  (`waitForFile`, `isProcessAlive`, `readArgv`, `readPrompt`), `/cli`
  (`writeFakeNdjsonCli`, `writeFakeJsonRpcCli`), and `/contract`
  (`describeProviderContract`, `expectTerminalDone`).

## Configuration

`config.ts` loads `.env` if present (without overriding existing env vars) and
reads `CORVUS_DATA_DIR` (default `./data`), `CORVUS_PORT` (default `4321`),
`GEMINI_API_KEY` (with `GOOGLE_API_KEY` fallback, required for Gemini
multi-speaker podcast TTS), `CORVUS_GEMINI_TTS_MODEL` (default
`gemini-3.8-flash-tts`), `CORVUS_FFMPEG_BIN` (default `ffmpeg`), and
`CORVUS_FFPROBE_BIN` (default `ffprobe`).

### Default model resolution

A model choice consists of `(provider, model, effort, fastMode)` and resolves in
the same order on both server and client (`resolveModelChoice` in
`@corvus/shared/models`):

```text
chat choice → notebook default → global default → first installed provider
```

Unavailable providers are skipped (and reported so the UI can note the
fallback), and unsupported model/effort/fast values fall back to the provider's
default (`clampChoice`). Global defaults live in `settings` (`GET`/`PUT
/api/settings`), notebook defaults in `notebooks.default_model_json` (`PATCH
/api/notebooks/:id`), and per-chat overrides on `threads`. Image-capable server
jobs (PDF agent pass and single-block redo) follow the same order, filtering to
providers with `complete()`. CLI chats still honor `--provider` and
`CORVUS_PROVIDER`.

Background work (the notebook overview, podcast scripts and book fixes) resolves
`resolveBackgroundModel`: the `backgroundModel` setting first (`PUT /api/settings`),
then the notebook and global defaults as above. Unset, it runs on whatever a new
chat in that notebook would.

**Build info.** At startup the server reads the version from the root
`package.json` and the commit it runs (`@corvus/shared/build-info`): from git only
when the Corvus directory is itself the top of a work tree (never a repository it
sits inside), with local changes meaning uncommitted edits to tracked files; else
from `.git-archival.txt`, which `git archive` stamps through `export-subst` (GitHub
source archives); else unknown. `GET /api/build`, `corvus --version` and the
server's first log line report it. Vite stamps the commit the web bundle was built
from into `import.meta.env.CORVUS_WEB_BUILD`, and Settings → About notes when it
differs from the server's.
