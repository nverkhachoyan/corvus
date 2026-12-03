# Design

How Corvus is built today: notebooks, live git/folder/file sources, books from
PDFs, harness providers, quizzes/flashcards, and built explorers. Scope lives
in [vision.md](vision.md).

## Shape

One Node process on the machine that holds the study repo. It binds to
`127.0.0.1` and is reached over an SSH tunnel or Tailscale.

The API guards against pages on other sites (`http/guard.ts`): a request's
Host must be a loopback name or a `*.ts.net` name (no DNS rebinding), and a
write with an Origin must be same-origin, or a loopback name standing in for
another on the same port, so a page from another local server can't write.
Clients with no Origin (curl, the CLI) pass. Request bodies are capped at
4 MB, except a PDF upload's own 100 MB.

```text
 Browser ──HTTP/SSE──▶ ┌──────────────── apps/server ────────────────┐
                       │ http ──▶ agent ──tools──▶ sources ◀── watcher│
                       │            │                 │        + git  │
                       │            ▼                 ▼               │
                       │        generators          index (FTS5)      │
                       │            │                 │               │
                       │            └──────▶ store ◀──┘               │
                       └── data/corvus.db, uploads/, books/, ingest/ ┘
                                     │               │
                       agent CLIs, reaching the  tools/pdf-extract (Python,
                       tools via `corvus mcp`    run with uv via execFile)
```

No queue, no worker process, no separate packages until a second consumer exists.

## Modules (`apps/server/src/`)

| Module           | Owns                                                                      |
| ---------------- | ------------------------------------------------------------------------- |
| `sources/`       | `Source` interface, git, folder, file and book sources, refs, path safety |
| `store/`         | SQLite connection, migrations                                             |
| `config.ts`      | the data dir and port from the environment                                |
| `settings.ts`    | global settings: the default model, Show thinking                         |
| `notebooks.ts`   | notebooks: create, rename, delete with everything in them                 |
| `registry.ts`    | registering, loading and removing sources                                 |
| `index/`         | chunking, FTS5 indexing, incremental re-index, search                     |
| `watch/`         | chokidar watchers that re-index changed paths                             |
| `agent/`         | system prompt, workspace digest, tool definitions                         |
| `generators/`    | quiz and flashcard schemas, citation checks, provenance                   |
| `providers/`     | harness adapters (Claude Code, Codex, Gemini, Grok), detection, models    |
| `chat/`          | threads, titles, running a turn through a provider                        |
| `mcp/`           | `corvus mcp`, the stdio MCP server over the tools                         |
| `books.ts`       | `corvus book add`: splitting a chapter into a book, keeping ids           |
| `book-flags.ts`  | a PDF book's flags, a person's fixes (overrides), agent edits             |
| `book-agent.ts`  | the agent pass over a PDF extraction, asking it about one block           |
| `ingest.ts`      | PDF jobs from the web: one-at-a-time runner, adding, re-extract           |
| `asides.ts`      | asides: checking, pinning one or a batch, staleness                       |
| `annotations.ts` | the learner's tags and notes on blocks, reading progress                  |
| `explorers.ts`   | built explorers: static checks, storage, render reports                   |
| `format.ts`      | line-numbered text for the `read` tool and the CLI                        |
| `evals/`         | `corvus eval`, the eval runner                                            |
| `http/`          | routes, SSE streaming, serving the web build                              |
| `cli.ts`         | the `corvus` command                                                      |

Dependencies point one way: `sources` and `store` know nothing about the agent,
and `http` and `cli.ts` sit on top of everything else.

## Sources and refs

Everything outside `sources/` addresses content by **ref**, never by absolute path:

```text
<sourceId>:<relative/path>[#L<start>-<end> | #b<block id>]
sysprog:exercises/chapter05/last-buffered/last.c#L40-72
notes:linking-cheatsheet.md
sysprog-book:ch06/01-disks-and-disk-partitions.md#bf279af
```

```ts
interface Source {
  readonly id: string
  readonly kind: 'git' | 'folder' | 'file' | 'book'
  list(glob?: string): Promise<Entry[]>
  read(path: string, range?: LineRange): Promise<string>
  version(path: string): Promise<string> // git blob hash or sha256
  changesSince?(marker: string): Promise<Changes> // git only
}
```

- **Git source:** a working tree on disk. Files are read live; versions come
  from `git hash-object`/`git ls-files -s`; history from `git log`/`git diff`
  via `execFile` (never a shell string).
- **Folder source:** a plain directory.
- **File source:** an uploaded Markdown file. The server keeps a copy
  at `data/uploads/<id>/<name>` and reads that folder like a folder source
  holding one file; it has no watcher. `sources/uploads.ts` is the only code
  that writes there: it creates the copy on upload and deletes the folder when
  the source is removed.
- **Book source:** a book Corvus keeps at `data/books/<id>/`:
  `book.yaml` (title, author, origin, each chapter's sections with their
  printed pages, heading block ids and anchors), `original/` (byte copies of
  the transcription's chapter files, with their sha256), `chNN/` (the reading
  copy) and `assets/chNN/` (the figures). `corvus book add <id> <folder>
  --chapter NN` splits a chapter of a transcription folder at its `##`
  headings (`00-front.md` holds the title, contents and opening paragraphs;
  each section is `NN-<slug>.md`; a chapter with none is one section named
  after it) and writes a
  marker line, `<!-- b:7f3a2c -->`, above every top-level block. Without the markers the
  files join back to the original byte for byte, which is checked before
  anything is written, along with unique ids and figures that resolve.
  A block's id is `b` plus six hex digits of a hash of its chapter, text and
  occurrence, lengthened on a collision; `--replace` lines up each section's
  old and new blocks by text hash (LCS) and keeps the ids of unchanged blocks
  and of a block changed alone between two unchanged ones, so asides stay on
  their passages. A new book is written once (`addBookChapters`: every chapter,
  the PDF, the flags and the index in one pass). A later chapter, a re-extract
  or a block fix writes only that chapter's files and `book.yaml`
  (`writeBookChapter` stages each file and renames it into place, then removes
  chapter files the write replaced; the PDF is copied only when `original/`
  does not already have it). Rendered pages are cached under `pages/` and are
  not part of the book. Every `.md` under `chNN/` is `reference`; `book.yaml`,
  `original/`, `flags/` and `pages/` aren't indexed; there is no watcher.
  `sources/books.ts` is the only code that writes there. A ref ending `#b<id>`
  names a block: tools, the file viewer and citation checks resolve it to the
  lines it holds now.
- **Books from PDFs:**
  `corvus book extract <file.pdf> [--pages a-b] [--chapter NN]` copies the
  PDF into a job folder, `data/ingest/<job>/`, and runs the extractor there
  (see [Books from PDFs](#books-from-pdfs)). `sources/books.ts` is the only
  code that writes a job. `book add <id> --job <job> --chapter NN` adds a
  chapter from it like any transcription, keeps the PDF in `original/` with
  `origin: {kind: pdf, file, sha256}`, and stores the job's flags with their
  page images in `flags/chNN/`.
- **Asides** are Corvus's
  additions to a book, rows in the `asides` table, never files in the book.
  Each hangs from one block with a scope (paragraph, section or chapter), a
  kind (`explain`, or `update`: newer than the book), a title, a short
  Markdown note, its book citations stored with each block's text hash (its
  own block first), outside sources by URL, an optional built explorer it
  mounts (`explorer_id`, set to null when the explorer is deleted), the chat
  it was pinned from (`source_thread_id`), and when and by whom it was
  written. They are added only at the learner's request, in three ways:
  - **Pin from the web:** `POST /api/notebooks/:nb/books/:id/asides` with
    `at` (a block id, or a ref into the book: a line ref pins to the block
    holding its first line, a whole file to its first block), title, note,
    kind and optional `explorerId` and `sourceThreadId`;
    `DELETE /api/asides/:id` removes one.
  - **`pin_aside`**, the agent's tool, takes the same fields and records the
    turn's thread.
  - **`corvus aside add <book> <file.yaml>`** adds a batch of text asides
    (kept in the study repo as `corvus-asides/<book>/chNN.yaml`);
    `aside list` and `aside remove` round it out.

  `createAside` and `addAsides` check every entry before writing any: the
  block exists (and heads a section or chapter for those scopes), every ref
  in the note resolves, and the explorer and chat belong to the book's
  notebook. On read (`GET …/asides?chapter=`), an aside is **stale** when a
  block it cites has a new hash or is gone; one whose own block is gone shows
  at the top of the section it was written in. Removing a book removes its
  asides.
- **Annotations** are the learner's own marks on a book, rows in the
  `annotations` table: tags (trimmed, lower case, no `#`, at most 12) and a
  short Markdown note on one block, optionally on words selected in it
  (`quote`). Each keeps its block's text hash, so one whose passage changed
  reads as **stale**, like an aside. `GET /api/notebooks/:nb/annotations`
  (filters `source`, `chapter`, `tag`) lists them by book, then in block
  order; `POST` creates one, `PATCH`/`DELETE /api/annotations/:id` change or
  remove it, and `GET …/annotations/tags` counts the tags in use.
- **Reading progress** is kept per book and chapter in `reading_progress`, so
  every device resumes in the same place: the chapter's last section, the
  sections opened, each section's scroll offset and the block at the top of
  the screen. `GET /api/notebooks/:nb/books/:id/progress` lists a book's
  chapters, most recently read first; `PUT …/progress/:chapter` with
  `{file, scrollY?, block?}` records a visit or a scroll (400 when the file
  isn't in that chapter). The Reader saves on opening a section and, debounced,
  on scroll, and lands where the server says once the saved progress has
  loaded.
- **Path safety** is enforced once, in `sources/`: refs resolve inside the
  root, `..` is rejected, and symlinks that leave the root are not followed.
- **Filtering:** `.gitignore`, plus per-source include/ignore globs and a
  per-file size limit stored with the source.
- **Roles:** each source maps globs to a role (`reference`, `work`,
  `progress`), so search can tell book text from your own code. They're
  stored in SQLite (a book's are fixed);
  a manifest file inside the study repo is a parking-lot idea.

## Books from PDFs

Python is used only for the
extractor, `tools/pdf-extract/`, a uv project on permissively licensed parts:
pypdfium2 for glyphs and fonts, Heron (ONNX) for layout. The server runs it
with `execFile`, `uv run --project tools/pdf-extract pdf-extract …`, or
whatever `CORVUS_PDF_EXTRACT` names; it never imports Python.

- **`extract`** writes a transcription folder (`chapters/`, `assets/`),
  `extract.json`, and `flags.json`: every check that failed, with its
  chapter, PDF page, block line and reason, and a 150 dpi image of each
  flagged page under `flags/`. Rules work from the PDF itself: the code font,
  one heading level per style, the body's edges, the PDF's own hyphenated
  words, page numbers, caption-led figure crops, chapters from the outline.
  Checks are the second opinion: glyph accounting per page, a second code
  extraction on the font's grid, captions and figures, heading levels, page
  order, code font in prose, table row widths, unsure line-end hyphens.
  A glyph's size is the size it was drawn at: when the PDF reports about 1 pt
  and a text matrix scales the glyph, the scaled size is used, so a heading
  or a mono face is not read as body text. A chapter title is the outline's;
  a slug or a blank title becomes the opener page's display title, or the
  slug read as words (`01-core-concepts` → Core Concepts,
  `20-appendix-a-creating-libraries` → Appendix A: Creating Libraries). A
  picture box that is prose in a frame, with no embedded image and no large
  form, becomes a blockquote; a short label (NOTE, TIP, WARNING) or a short
  all-caps title is bold inside it, not a heading. A line-end hyphen joins
  when the joined form is in the bundled English wordlist and the hyphenated
  form is not; a compound the dictionary does not know stays flagged. Code
  indent is measured from the glyph origin, the same x the code grid uses.
  `outline` also returns the PDF's Title and Author when the document info
  sets them.
- **The agent pass** (`book extract --agent <provider>[:<model>]
  [--agent-pages flagged|all] [--book <id>]`) is off unless asked for. Any
  provider with `complete()` gets each page's image, the chapter's outline,
  the checks' notes and the page's Markdown, and returns Markdown. Claude
  Code implements it directly; Gemini and Grok implement it as one ACP
  `session/prompt` (the page image, then the text, and no MCP tools).
  `pdf-extract agent-check` decides each page with the wording check
  (`wording.py`): layout may change, wording may not; characters that can be
  markup move only toward the PDF's count; a `FIGURE: x0 y0 x1 y1` box may
  take the words inside it and is cropped from the PDF; an uncaptioned crop
  (`![Figure on page N](...)`) may be dropped, and characters whose centers
  sit in that crop are excused, while a captioned image that disappears
  still fails; a code line keeps its inner spacing unless its page's code
  grid was flagged. Accepted pages go into the job and close their flags,
  except line-end hyphens, which the agent can't settle either. A quota,
  billing or authentication error stops the pass at once, and so do two
  provider errors in a row; neither records a fake refusal, and pages
  already accepted stay in the job. `/api/status` marks a provider
  `images: true` when it implements `complete()`. Every edit is recorded in
  the job's `edits.json`, and `book add` keeps them in `book_edits`;
  `book edits <id> [--refused]` lists them.
- **Replay on re-extraction:** `book add --replace` from a new job first
  replays recorded accepted edits on pages whose extracted text is the same,
  then a person's fixes (`book_overrides`) where their old text still
  stands; a fix made on the extractor's text wins over the agent's edit of
  its page. `--book <id>` on `book extract` skips the agent for pages either
  covers. Flags move with the lines; a closed flag stays closed while its
  kind and block hash match.
- **Fixing in the Reader:** open flags stay hidden until the reader turns on
  extraction notes. A flagged block then shows one quiet line, "Check
  against page N of the PDF". It opens the fix view: the page image beside
  the block's Markdown, with the agent's edit of the page and the draft's
  changes as line diffs. The person edits the block or asks the agent to
  redo it (`POST …/blocks/:block/ask`, on the notebook's default model when it
  takes images: the server checks the page with the
  new block in it, `pdf-extract wording-check`, and returns a proposal), then
  saves the fix (`POST …/blocks/:block/fix`), which `overrideBlock` applies
  as `--replace` does, so ids and asides stay; or accepts the block as it
  is, which closes its flags. Any block that names a PDF page can open that
  page of the original without opening the fix view.
- **In the web app:**
  `POST /api/ingest` takes a PDF as the request body (at most 100 MB) and
  makes a job whose chapters `pdf-extract outline` proposes from the PDF's
  outline, without the layout model. The person corrects numbers, titles and
  first and last pages, with page images rendered on request
  (`GET /api/ingest/:job/pages/:n`, 40 dpi, kept in the job's `thumbs/`).
  `POST …/extract` runs `extract --chapters <file.json> --progress` in the
  background, in one run so the rules span the chapters, then the optional
  agent pass. `ingest.ts` runs one job per server: a second start is a 409
  naming the running one, a cancel kills the extractor, and progress lines on
  stderr are kept in memory and merged into `GET /api/ingest/:job`, which the
  page polls every second. A run writes into its own folder inside the job and
  replaces the last run's output only when it succeeds. `POST …/add` adds every
  chapter of a new book with `addBookChapters` (one write, one flag
  transaction, one index pass; into a new notebook if asked; a half-added book
  is removed again) and deletes the job. A chapter added later is `addBook`.
  `POST /api/notebooks/:nb/books/:id/chapters/:ch/reextract` makes a job from
  the PDF in the book's `original/`, with the chapter's range from its
  `full-pdf-page` markers; adding it replaces the chapter as `--replace` does.
  `GET /api/notebooks/:nb/books/:id/pages/:page` renders that page of the
  book's PDF (cached under `pages/`) as `image/png`. On start, the server
  fails jobs still marked extracting ("Interrupted by a server restart") and
  deletes jobs not updated for 7 days.

## Index

- **Chunking:** Markdown by heading (keeping the heading path); C and other
  code by top-level block (brace matching is enough to start); everything else
  by fixed line windows. Each chunk keeps `ref`, line range, `version` and role.
  A `## Contents` link list (a book chapter's front matter has one) is left
  out, though prose after it is kept, and so is a Markdown chunk with nothing
  but headings, marker comments and Corvus's PDF extraction note, so a search
  lands on the chapter's prose instead of its outline.
- **Search:** one FTS5 table with the `trigram` tokenizer, so identifiers like
  `st_ino` and `utmp` match. Results are ranked with `bm25`.
- **Incremental:** the watcher (chokidar) reports paths; a path is re-chunked
  only if its version changed. On startup, compare stored versions with the
  tree to catch changes made while Corvus was down.
- The index is derived data and can be rebuilt from sources at any time.

## Agent

A chat turn goes to a **provider**, which streams normalized events (text,
thinking, tool call, tool result, done, error) back to the caller.

- **Harness providers** spawn an installed agent CLI headless (Claude Code
  first; Codex, Gemini and Grok also have adapters). The CLI connects to
  `corvus mcp` for tools, runs in a scratch directory with built-in edit and
  shell tools disabled, and gets the system prompt and workspace digest
  through its prompt flags. Claude Code runs with `--include-partial-messages`,
  so its text streams as it is written and a long tool call's input shows as
  `tool_input` progress ("Writing the explorer… 6 KB"), which isn't stored; the
  turn's backlog joins streamed text so a late attach replays a short list.
- **Reasoning** streams as `thinking` events where the provider sends it
  (fixtures of real turns in `apps/server/src/providers/fixtures/`):
  - **Claude Code** sends thinking only with `--thinking-display
    summarized` (a hidden flag; without it the blocks arrive empty), so the
    text is Claude's summary of its reasoning, not the raw reasoning.
    Redacted thinking emits nothing.
  - **Grok** sends `agent_thought_chunk` updates over ACP, mapped as they
    arrive. **Gemini** shares the same ACP mapping.
  - **Codex** maps `item/reasoning/summaryTextDelta` and asks for summaries
    with `summary: 'auto'` on `turn/start`.
  - Gemini and Codex weren't installed when this was built, so their
    mappings follow the protocols and haven't been checked against a real
    turn.
  - A provider or model that sends no reasoning simply shows no block.
- **What Corvus adds as events pass through `chat/turn.ts`**
  (`chat/events.ts`): `at` (the answer's text length) on thinking and tool
  calls, `startedAt` on a tool call and `durationMs` on its result. A thinking
  segment ends at the next text, tool call or `done`; Corvus then sends an
  empty `thinking` delta carrying the segment's `durationMs`. The turn's
  backlog joins thinking deltas like text.
- **What a message keeps** (`events_json`): tool calls and results, thinking
  merged into one event per segment (cut at 20 KB with a marker), and the
  turn's `done` with its duration. Reasoning is never sent back as history and
  is never part of the message's text, so Copy, Pin and Quiz on cited refs
  ignore it. Older messages have none and load unchanged.
- **API providers** (through the Vercel AI SDK) are
  not built; an OpenRouter provider is in the [parking lot](parking-lot.md).

```ts
interface ChatProvider {
  readonly id: string // 'claude-code', 'codex', 'gemini', 'grok'
  readonly label: string
  listModels(opts?: { probe?: boolean }): Promise<readonly ModelOption[]>
  detect(): Promise<Detection>
  turn(input: {
    system: string
    messages: ChatMessage[]
    resume?: string
    signal: AbortSignal
  }): AsyncIterable<ChatEvent>
}
```

**Tools** are defined once in `agent/tools.ts` and served through the MCP
server (and, later, to an API provider's tool loop). All are read-only on sources; `save_*` tools
write only to Corvus's store.

| Tool                                                | Returns                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `sources()`                                         | registered sources and what their roles mean                     |
| `search(query, roles?, sources?, limit?)`           | ranked chunks with refs and snippets                             |
| `read(ref)`                                         | live file text, line-numbered, capped in size                    |
| `list(ref)`                                         | directory entries                                                |
| `recent_changes(source?, since?)`                   | commits (message + file stats) and uncommitted files             |
| `save_quiz`, `save_flashcards`                      | validates and stores an artifact with provenance                 |
| `render_explorer`                                   | checks and stores a built explorer, waits for its render report  |
| `pin_aside`                                         | pins a note (and a built explorer) under a book block            |
| `book_toc(source, chapter?)`                        | a book's chapters, or one chapter's sections with refs and marks |
| `list_annotations(source?, tag?, chapter?, limit?)` | the learner's tags and notes with block refs                     |

**MCP server:** `corvus mcp` serves the tools over stdio. On start it runs a
catch-up index and watches all sources, so a CLI session always sees current
work. It also lets a coding harness in the study repo use Corvus directly.

**Workspace digest:** built in code at the start of each thread, with no model
call. It holds commits since the thread's last-seen SHA, uncommitted files, and
the newest progress notes (files with the `progress` role). A book gets a few
lines however long it is (`agent/study.ts`): title, author, chapter and section
counts, where the learner last read, a summary of their tags, and a pointer to
`book_toc` for the outline. It goes into the
system prompt and stays small: messages and stats, no diffs.

**Reading context:** a turn from the companion beside the Reader carries `reading`
(`{bookId, chapter, section?, block?}`: the section open and the paragraph a
link landed on or last at the top of the screen). The agent gets a
"[Currently reading in the Reader…]" header with the book, chapter, section
ref and paragraph ref ahead of the message; the thread stores only what was
typed. `sources()` also names each book's title, chapter count and last read
section.

**Review context:** a turn from the companion beside Review carries `review`
(`{artifactId, item?, answer?, revealed?}`: the quiz or deck, the question or
card on screen by its index, the choice picked, and whether it was checked or
turned). `agent/review.ts` turns it into a "[Currently in Review…]" header
with the question and its choices, or the card's front, and only what the
screen shows: the learner's answer, the right one and the explanation once
checked, a card's back once turned, otherwise a note not to give it away. An
artifact from another notebook adds nothing. Like the reading header it goes
with that message only.

**Continuity:** threads and messages are stored by Corvus. A provider's own
session id is kept on the thread as a resume hint only. Past chats are not
searchable by the agent yet (a parking-lot idea).

## Built explorers

The agent answers with an interactive page it writes on the spot, called with
`render_explorer(title, caption, html, cites?, replaces?)`.

- **Checks before anything renders** (`explorers.ts`): `html` ≤ 64 KB; no
  `<script src>`, stylesheet links, network URLs, imports outside the kit, or
  `vh`-style units;
  `cites` pass the citation checker (their versions are recorded); `replaces`
  names an explorer in the same chat. A failure is an error result and
  nothing is stored.
- **Storage:** an `explorers` row per call (HTML, caption, cites and
  provenance, the kit version, `replaces`, the last saved state, the first
  render report), keyed by notebook and thread. Not an artifact, but listed
  in the Library and pinnable onto a book as an [aside](#sources-and-refs).
  API: `GET /api/explorers/:id`, `PUT /api/explorers/:id/state` (≤ 16 KB),
  `DELETE /api/explorers/:id`, and `GET /api/notebooks/:nb/explorers` (newest
  first with where each is pinned, leaving out one whose render failed or
  that a later one replaces, unless an aside mounts it).
- **One frame everywhere:** `features/explorer/ExplorerFrame.tsx` mounts an
  explorer in chat from its tool call (`AnswerBody`) and anywhere else from
  its id (`SavedExplorer`: a Reader aside, the Library's dialog), with the
  same sandbox, theme following and saved state.
- **Self-repair inside the tool call:** the chat turn sets `CORVUS_VIEWER=web`
  and `CORVUS_TURN_STARTED_AT` for `corvus mcp`, and keeps `tool_call id →
  sha256(html)` while it runs. The browser mounts the explorer from the
  `tool_call` event (Claude Code emits it before the tool runs) and posts
  `{toolCallId, status, errors}` to `POST /api/threads/:id/explorer-reports`,
  accepted only while that turn runs. The server writes it onto the row with
  that thread and hash, and the tool, polling the row every 150 ms for up to
  10 s, returns `ok`, the errors (with lines in the agent's HTML) as an error
  result, or "no viewer confirmed it". After two failed renders in a turn it
  stops and tells the agent to explain in text.
- **Placement:** the turn stamps each `tool_call` with `at`, the answer's text
  length at that moment, so an explorer renders where it was called.
- **The kit** is served under `/kit/<version>/` with CORS open on that path
  only: three (and its addons), d3, Observable Plot and KaTeX, Corvus's fonts,
  and `corvus.css`, which styles plain HTML in Corvus's tokens. The module
  list lives in `@corvus/shared/kit`; `apps/web/scripts/build-kit.mjs` checks
  the installed versions against it, bundles the files into
  `apps/web/public/kit/` (ignored, built on `dev`, `build` and `test`) and
  writes `manifest.json` with hashes. The import map and the tool description
  come from the same list. A stored explorer keeps loading its kit version;
  every version in `KIT_VERSIONS` is built, each with its own
  `apps/web/kit/<version>/corvus.css` (v2: canvases pass vertical swipes to
  the chat unless they have class `drag`, sliders stay 44px tall in a stacked
  label, and `<b>`/`<strong>` are 600; v3: in a label made a column, a span or
  div and the slider span the label, so a name/value row spreads out).
- **Sandbox:** `<iframe sandbox="allow-scripts" srcdoc>` without
  `allow-same-origin`. `wrap()` (`features/explorer/explorerFrame.logic.ts`)
  puts a CSP (`default-src 'none'`, scripts, styles and fonts from the kit
  only, `connect-src 'none'`), the import map, the live theme tokens and a
  bootstrap ahead of the agent's HTML. The frame's `Origin: null` writes are
  refused by the guard, and a test pins that down.
- **Never a scroll container:** the bootstrap reports the content's height on
  every change (the larger of the root's box and the body's scroll height)
  and `wrap()` sets `html { overflow: hidden }`, so the frame is exactly as
  tall as its content up to `MAX_FRAME_HEIGHT` (2000px), and wheel and touch
  reach the chat. Past the cap the rest is cut off and the render report gets
  a `size` error. A capturing listener stops wheel events without Ctrl or Cmd
  before any explorer code sees them. `useStickToBottom` keeps the chat at
  the bottom when a frame grows, if the reader was there. Browser tests run
  real wheel input in Chromium and Firefox and touch in Chromium, at 390px
  and on desktop.
- **Bridge:** JSON-RPC 2.0 notifications over `postMessage`, named after MCP
  Apps where the meaning matches: `ui/notifications/size-changed`,
  `ui/notifications/initialized`, `ui/notifications/host-context-changed`
  (theme), `ui/message` (`corvus.ask`, which fills the composer and never
  sends), and Corvus's own `corvus/error`, `corvus/ready`, `corvus/state` and
  `corvus/context-lost`. Messages are accepted only from the frame's window.
- **Lost WebGL contexts:** Chromium keeps 16 WebGL contexts across all frames
  and drops the oldest past that. The bootstrap listens for
  `webglcontextlost` and tells the host, which puts the frame away behind
  "Paused to save memory. Tap to reload" and remounts it, with its latest
  state, on a tap. It never reloads one on its own, so frames competing for
  contexts can't evict each other in a loop; one that scrolls out of the
  mount range comes back as a fresh frame anyway.

## Generators

Each generator is the same pipeline:

```text
scope ─▶ gather context ─▶ structured output (zod) ─▶ validate ─▶ store + provenance
```

- **Scope:** `{ refs?: string[]; changesSince?: string; query?: string }`.
  "Quiz me on this week's work" and "flashcards for chapter 6" both reduce to it.
- **Quiz:** questions with choices, answer, explanation and citations;
  attempts are stored.
- **Flashcards:** front, back and citations. Review is a simple flip-through;
  spaced repetition comes later.
- **How it runs:** generation is a chat turn. The agent resolves the scope with
  the read-only tools and then calls `save_quiz` or `save_flashcards`. The
  tool checks every citation against the live files (the source exists, the
  file exists, the range is inside it) and stores nothing if any citation fails.
  Each turn passes its thread id and requested model to the MCP server through
  the environment, and the stored model is corrected afterwards to the one the
  provider reports.
- **Provenance:** every artifact records the `(source, path, version)` of each
  file it cites, as `source.version()` reports it at save time. The artifacts API compares
  these with the live versions and reports stale files; regeneration comes
  later.
- Generation runs inside the chat turn and streams progress; there is no job
  queue.

## Notebooks

A notebook is a named workspace with its own sources, chats and library. Source
ids stay global, so a ref names one file whichever notebook holds it. A chat's
tools, digest and search see only its notebook: `createToolContext(db,
notebookId)` refuses other notebooks' sources, and the chat turn passes
`CORVUS_NOTEBOOK_ID` to `corvus mcp`. Notebook-wide API routes sit under
`/api/notebooks/:id/` (status, sources, upload, threads, artifacts, search);
routes that name one item by id stay global. The CLI takes `--notebook`, then
`CORVUS_NOTEBOOK`, then the only notebook. The 0010 migration put everything
from before into `default` ("My notebook").

## Data model

Plain SQL with numbered migrations in `store/migrations/`. Built-in
`node:sqlite`, so there are no native dependencies.

```text
notebooks   id, name, created_at, default_model_json
settings    key, value_json (defaultModel: the global default model; showThinking)
sources     id, notebook_id, kind, root_path, config_json, last_indexed_at
chunks      id, source_id, path, start_line, end_line, version, role, heading, text
chunks_fts  FTS5(text, path, heading) over chunks, tokenize = trigram
threads     id, notebook_id, title, created_at, last_seen_sha, last_seen_json, provider,
            provider_session, model, effort, fast_mode
messages    id, thread_id, role, content, tool_calls_json, events_json, model,
            effort, fast_mode, created_at
artifacts   id, notebook_id, kind, title, scope_json, payload_json, model, created_at,
            thread_id
provenance  artifact_id, source_id, path, version
attempts    id, artifact_id, answers_json, score, created_at
asides      id, notebook_id, book_id, block_id, scope, kind, title, body, cites_json,
            outside_json, explorer_id, source_thread_id, created_at, created_by
annotations id, notebook_id, source_id, path, block_id, block_hash, quote, tags_json, note,
            created_at, updated_at
reading_progress  notebook_id, book_id, chapter, section, block_id, scroll_json,
            visited_json, updated_at; primary key (book_id, chapter)
book_flags  id, book_id, chapter, block_id, block_hash, kind, reason, pdf_page, image,
            status (open | accepted | fixed), created_at, resolved_at
book_overrides  id, book_id, chapter, block_id, pdf_page, old_text, new_text, created_at
book_edits  id, book_id, chapter, pdf_page, provider, model, status (accepted | refused),
            reason, old_text, new_text, created_at
explorers   id, notebook_id, thread_id, html_sha256, title, caption, html, cites_json,
            provenance_json, kit_version, replaces, state_json, report_json, model,
            created_at
```

PDF ingest jobs aren't in the database: each is a folder under
`<data dir>/ingest/<job>/` whose `job.json` holds its state (status,
chapters, the chapters last extracted, agent options, summaries, error,
re-extract target, the PDF's Title and Author when the document info sets
them, timestamps), written only by `sources/books.ts`.

## Web

React 19 + Vite SPA in `apps/web`, built and served by `apps/server`, sharing
API DTO types from `packages/shared`. It opens on the home page, a list of
notebooks; inside a notebook, Chat, Review (quizzes and flashcards),
the Reader (a book Corvus keeps, a section at a time, with Corvus's asides and your own tags and notes) and Sources fill the main pane;
a collapsible left rail shows each source as a file tree with its git status
(a book as a row that expands to its chapters, each opening the Reader); chats
are switched from the top bar's title; a file, picked in the tree or cited,
opens in the rail in place of the tree, and a right panel holds the
**Library** (beside the Reader and Review, the **companion**: one chat that
follows you, your notes in the Reader, and the Library). See
[ui.md](ui.md).

- **Folders (`apps/web/src/`):**
  - `routes/` — one file per route, from which `@tanstack/router-plugin`
    generates `routeTree.gen.ts`. Each route's component loads on demand.
  - `app/` — `App.tsx` (providers only), `router.tsx` (creates the router with
    hash history), `NotebookShell.tsx` and `Shell.tsx` (a notebook's layout),
    `Rail.tsx`, `TopBar.tsx`, `DialogHost.tsx`, `ConfirmHost.tsx`, `queryClient.ts`, `breakpoints.ts`, and the single global
    shortcut listener (`useShortcuts.ts`, `shortcuts.logic.ts`).
  - `api/` — `client.ts`, `sse.ts`, key factory (`keys.ts`), and TanStack Query
    hooks per resource (`notebooks.ts`, `status.ts`, `threads.ts`, `artifacts.ts`, `files.ts`,
    `search.ts`, `sources.ts`, `books.ts`, `explorers.ts`, `ingest.ts`,
    `annotations.ts`, `settings.ts`).
  - `state/` — small zustand stores for UI state (`layout.ts`, `dialogs.ts`,
    `confirm.ts`, `draft.ts`, `asides.ts`, `flags.ts`, `companion.ts`) and `route.ts`, the typed adapter over the router.
  - `features/` — one folder per domain (`home/`, `chat/`, `threads/`, `files/`,
    `library/`, `review/`, `reader/`, `pdf/`, `explorer/`, `sources/`, `palette/`, `settings/`), each holding its
    components, hooks, co-located CSS, and pure `*.logic.ts` modules.
  - `components/ui/` — shadcn/ui Base UI (`base-nova`) primitives
    (`button`, `badge`, `collapsible`, `dialog`, `alert-dialog`,
    `dropdown-menu`, `input`, `kbd`, `label`, `popover`, `progress`,
    `radio-group`, `select`, `switch`, `tabs`, `textarea`, `toggle`,
    `toggle-group`, `tooltip`), with `cn` from shadcn's `cn` package.
  - `components/ai-elements/` — AI Elements chat primitives (`conversation`,
    `message`, `prompt-input`, `shimmer`, `suggestion`, `tool`) adapted to
    Base UI and Corvus's `ChatEvent` model.
  - `ui/` — Corvus-specific shared primitives (`Markdown`, `HighlightedCode`,
    `Hint`, `StateLine`, `ConfirmDialog`).
  - `styles/` — `globals.css` (Tailwind CSS v4 + shadcn theme bridge) and
    layered base sheets (`tokens.css`, `base.css`, `primitives.css`,
    `markdown.css`, `syntax.css`).
  - `lib/` — pure utilities (`refs.ts`, `study.ts`, `models.ts`, `highlight.ts`,
    `mdx.ts`, `time.ts`, `artifacts.ts`, `resize.ts`, `storage.ts`, `theme.ts`,
    `clipboard.ts`).
  - `test/` — browser test setup and typed fake `fetch` router (`fakeApi.ts`).
- **Data and state:** server data flows through TanStack Query 5
  (`networkMode: 'always'`, `retry: false`, `refetchOnWindowFocus: false`
  except status and threads; polling pauses in hidden tabs). Streaming chat
  turns use a pure reducer over `TurnStreamEvent` (`features/chat/turn.logic.ts`)
  wrapped in `useTurn.ts`, writing completed messages into the thread detail
  cache (`staleTime: Infinity`) and detaching without cancelling the server
  turn when switching threads. The companion's chat (beside the Reader and
  Review) is the same `ChatView`, embedded with its own thread instead of the
  route's: `state/companion.ts` keeps it by one pure rule
  (`features/reader/companion.logic.ts`: the last thread open in the Chat
  view unless one was picked in the panel since), and keeps what Review has on
  screen (`features/review/reviewContext.logic.ts`) for its turns.
  Passages handed to the chat (`sendToChat` with `context`) ride in the draft
  as `{ref, label, quote}` chips and go into the message as each ref and
  quote before the question (`features/chat/context.logic.ts`). A chat starts
  on the notebook's resolved default from its status; the chip changes only
  that chat (`features/chat/useModelSelection.ts`), and the picker's fields
  (`features/chat/ModelFields.tsx`) are shared with the Settings dialog and a
  notebook's Default model… (`features/settings/`). UI state lives in zustand stores (`layout`,
  `dialogs`, `confirm`, `draft`, `companion`), persisting existing `corvus.*` localStorage
  keys directly; routing is TanStack Router with hash history: `#/` is the
  home page, and a notebook's views are `#/n/:id/chat/:thread`,
  `#/n/:id/review/:artifact`, `#/n/:id/read/:book/:chapter/:section[/:block or
  /Lx-y]` and
  `#/n/:id/sources`. Links from before notebooks redirect into `default`.
  Views read and change the route through `state/route.ts`, and notebook-wide query keys
  carry the notebook id.
- **Styles:** Tailwind CSS v4 (`@tailwindcss/vite`) with shadcn/ui (`base-nova`
  on `@base-ui/react`) and AI Elements in `components/`, bridged onto Corvus's
  `tokens.css` variables via `styles/globals.css`, alongside co-located feature
  CSS in `@layer tokens, theme, base, primitives, features, components,
  utilities;` (with `@media (prefers-reduced-motion: reduce)` unlayered).
  Tailwind's type scale is Corvus's (`--text-xs` 11px … `--text-display`),
  so `text-sm` and `var(--text-sm)` agree, and the shadcn primitives are
  tuned to Corvus's shape (4px controls, 12px dialogs), control size (13px)
  and touch rules (`pointer-coarse:` heights). Utilities beat feature CSS,
  so a component whose consumers lay it out themselves (Dialog's geometry,
  RadioGroup's stack) keeps its defaults as a class in the `primitives`
  layer (`.dialog-content`, `.radio-group`) rather than as utilities.
  Stacking: dialogs 50–60, confirmations 65, menus and popovers 70,
  tooltips 80. Each element's breakpoint, `(pointer: coarse)`, and `(hover: hover)` rules sit
  beside its base rule; shell states use `data-*` attributes (`data-rail`,
  `data-panel`, `data-view`, `data-resizing`, `data-active`).
- **Tests:** three Vitest projects (`apps/web/vitest.config.ts`): `unit` in Node
  (`*.test.ts`, including pure `*.logic.test.ts` suites), `browser` in
  Playwright Chromium (`*.browser.test.tsx`, covering shell layout/focus/Esc,
  chat streaming, study flows, and file line selection against `test/fakeApi.ts`),
  and `browser-firefox`, which runs the four explorer suites (scroll,
  lifecycle, kit CSS, context loss) again in Firefox. The 16-context test is
  Chromium's limit, so it is skipped there.
- **Shared test helpers** live in `packages/testing` (`@corvus/testing`, a
  dev dependency of both apps): `/server` has `tempDir` (removed after each
  test), `git`, `commitAll`, `writeFakeCli` and `collect`; `/web` has the
  browser tests' `waitFor` and `sleep`. Helpers that need app code (a test
  database, the fake API) stay in their app.

## Configuration

Environment variables, read once in `config.ts`: `CORVUS_DATA_DIR` (default
`./data`) and `CORVUS_PORT` (default 4321). Sources are registered through the
CLI or API and stored in SQLite.

**Default models.** A model choice is the set the composer's chip holds:
provider, model, effort and fast mode. Which one answers resolves in one order,
on the web app and the server alike (`resolveModelChoice` in
`@corvus/shared/models`):

> the chat's own choice → the notebook's default → the global default → the
> first installed provider (with its default model)

A level whose provider isn't installed is passed over, and the resolved value
names the levels it skipped, so the UI can say "Grok CLI isn't installed ·
using Claude Code". A model, effort or fast mode the provider no longer offers
falls to that provider's default (`clampChoice`). The global default is the
`defaultModel` row of `settings` (`GET`/`PUT /api/settings`, in
`apps/server/src/settings.ts`), a notebook's is `notebooks.default_model_json`
(`PATCH /api/notebooks/:id` with `defaultModel`, or `null` to inherit), and
`/api/notebooks/:id/status` returns the notebook's resolved default. A thread
created without a provider starts on it; a chat's own choice is stored on its
thread. Server jobs that pick a provider themselves follow the same order: the
fix view's **Ask the agent** takes the notebook's default when it has
`complete()` (images), else the first available provider that does, and the
PDF page's agent pass starts on the default when it takes images. The CLI's
`--provider` and `CORVUS_PROVIDER` still pick for CLI chats.
