# Roadmap

Each milestone ends with a **done test** that is checked by hand against the
real study repo. A milestone is not done until its test passes.

v1 was milestones 0–3. Since then, features the author asks for are built
directly; a large one gets a milestone here first, with a done test.
Candidates are in the [parking lot](parking-lot.md).

## Open

### Milestone 6: Uploaded Markdown sources

Decision in [ADR-0006](adrs/0006-uploaded-files-as-sources.md).

**Done test:** from a phone over the tunnel, upload two Markdown files in the
Add source dialog; each becomes a `file` source with its own row in the rail,
opens in the file viewer, and a chat answer cites one of them. Removing one
deletes its copy under `data/uploads/`.

- [x] ADR-0006 and this milestone
- [x] Server: `file` source kind, upload endpoint, copies under `data/uploads/`
- [x] Web: Upload files in the Add source dialog and on the Sources page
- [x] Web: `file` sources in the rail and the Sources table
- [x] Tests, `docs/ui.md` and `docs/design.md`
- [ ] Done test checked

### Milestone 7: Read chapter 6 in Corvus

Decision in [ADR-0008](adrs/0008-guides-corvus-keeps.md). The `learn/` rewrite
of chapter 6 becomes a guide Corvus keeps, read in a Reader of its own, to
prove the format and the reading experience before Corvus writes guides itself.

**Done test:** on a phone over the tunnel, in Corvus: open the chapter 6 guide
from the rail and read "Filesystem Structure" in the Reader; tap a book
citation and see that page of the transcription in a sheet; answer a Predict
and reveal a Check; come back later and Continue where you left off; ask "how
do sparse superblock backups work?" and get an answer citing the guide (said
to be Corvus's guide) and the book, whose guide citation opens the Reader at
those lines; make a quiz on one guide section; open an explorer from its card.

- [x] ADR-0008 and this milestone
- [x] Server: `guide` source kind, `guide` role, `sources/guides.ts`,
      `corvus guide add` with `guide.yaml`, ref and link checks,
      `GET /api/guides/:id`
- [x] Web: guide blocks (check, predict, callout, key ideas, explorer card),
      ref links as labelled chips, heading anchors
- [x] Web: the Reader (contents, sections, citation sheet, progress), guide
      rows in the rail, guide refs open the Reader
- [x] Import chapter 6 (`scripts/import-learn-guide.mjs`); `sysprog` stops
      indexing `learn/`
- [ ] Done test checked

### Milestone 8: Notebooks

Decision in [ADR-0010](adrs/0010-notebooks.md); working plan in
[plans/m8-notebooks.md](plans/m8-notebooks.md).

**Done test:** on a phone over the tunnel, Corvus opens on the home page, which
lists "My notebook" with everything from before; an old `#/chat/:id` link
still opens that chat. Create a second notebook, add a source to it, and ask a
question: the answer cites only that notebook's source, and its chats and
library hold only what was made there. Deleting it leaves "My notebook"
untouched.

- [x] ADR-0010 and this milestone
- [x] Server: notebooks table and migration, notebook-scoped sources, threads,
      artifacts, search, tools and digest, `/api/notebooks`
- [x] CLI: `--notebook` and `corvus notebook`
- [x] Web: home page, `#/n/:notebookId/` routes, legacy redirects
- [x] Tests, `docs/ui/home.md`, `docs/ui.md` and `docs/design.md`
- [ ] Done test checked

### Milestone 9: Explorers in the Reader

Decision in [ADR-0012](adrs/0012-explorers-in-the-reader.md). Chapter 6's
explorers run inside the Reader, from a catalog any guide can place.

**Done test:** on a phone over the tunnel, in Corvus: open "Disk Geometry" in
the Reader and use the 3D disk explorer by touch without leaving the page; in
"Filesystem Structure", switch the partition layout to sparse superblocks and
see the groups with backups; step the VFS dispatch on "The Virtual
Filesystem". Every one of chapter 6's 18 explorers loads in light and dark at
390px without horizontal scroll, and `corvus guide add` refuses a guide that
names an explorer the catalog doesn't have.

- [x] ADR-0012 and this milestone
- [x] Shared explorer catalog; `corvus guide add` checks `explorer` blocks
- [x] Web: explorer kit, the `explorer` block, lazy loading and error
      boundary in the Reader
- [x] Web: chapter 6's 17 explorers ported, with logic tests
- [x] Import chapter 6 again with `explorer` blocks
- [x] `docs/design.md`, `docs/ui.md`
- [ ] Done test checked

### Milestone 11: Explorers in chat

Decision in [ADR-0015](adrs/0015-built-explorers-in-chat.md);
research and spike plan in
[research/inline-explorers.md](research/inline-explorers.md). The agent
answers in chat with an explorer it builds, run in a sandboxed frame. Claude
Code first. A spike comes before the rest of the agenda; it can end the
milestone.

**Done test:** on a phone over the tunnel, with Claude Code and chapter 6,
the five prompts in the research note's spike each give an explorer that
renders without errors (or after one repair), fits the theme in light and
dark at 390px, keeps its control positions across a reload, and is graded
useful for studying; the off-book prompt says it isn't in the sources.

- [x] ADR-0015 and this milestone
- [x] Spike: `render_explorer`, the browser render report, `/kit/v1/`,
      `ExplorerFrame`, saved state; results in `evals/results/`
- [x] Server: `cites` and `replaces`, static checks, retry cap
- [x] Web: explorers at their text offset, lazy mount, live theme, hang
      marker, `corvus.ask`
- [x] Kit: KaTeX, manifest, the tool description generated from it
- [x] Tests, `docs/design.md`, `docs/ui/chat.md`; accept ADR-0015
- [ ] Done test checked

### Milestone 12: Books from PDFs

Decisions in [ADR-0016](adrs/0016-books-from-pdfs.md) and
[ADR-0017](adrs/0017-chapters-without-sections.md); research in
[research/pdf-ingestion.md](research/pdf-ingestion.md). A PDF goes in, and a
book in the ADR-0013 layout comes out, with no corrections written for that
book. A Python extractor on permissively licensed parts applies rules worked
out from the PDF. An optional agent pass, with a provider the user picks,
fixes layout under a wording check. The book is added with what is still
flagged, and the user fixes flagged blocks in the Reader.

**Done test:** on a copy of the data dir, extract
`pdfs/06-overview-of-filesystems-and-files.pdf` from the study repo and add
it as `sysprog-pdf`. Diff its `ch06` against `sysprog-book`'s, with block
markers, the Contents list and editorial lines stripped. It passes when:

- the 13 sections, slugs, titles, printed page ranges and anchors are the
  same;
- all 51 headings are at the right level;
- the 4 tables have the same shape, with no false tables;
- at least 108 of 112 code blocks are exact, and every one that isn't is
  flagged;
- word recall is at least 0.999 and precision at least 0.995;
- all 9 figures are on the right pages;
- every other difference is flagged or explained.

Run it again with the agent pass on: no score is lower, and every refused
edit is listed. On a phone, "Filesystem Structure" reads like
`sysprog-book`, and a flagged block fixed there keeps its block id and aside
through a re-extract and `--replace`. A held-out PDF from another publisher
goes through extract and add, with its flag count and the time to fix them
recorded.

- [x] ADR-0016 and this milestone; the author's decisions on the extractor
      stack, the agent pass's default and flags
- [x] A LICENSE for Corvus (Apache-2.0)
- [x] Extractor: `tools/pdf-extract/` from the research prototype, pinned with
      uv: pypdfium2 glyphs, Heron (ONNX) layout, PyMuPDF only as the
      fallback; writes the transcription folder, `extract.json` and
      `flags.json`, with an image of each flagged page
- [x] Rules: code font, heading levels (one style, one level), body edge,
      hyphen vocabulary, merging boxes that share a baseline, page numbers,
      caption-led figure crops, chapters from the outline, code language
      tags, inline code in table cells
- [x] Checks: glyph accounting per page, second code extraction, captions
      and figures, heading consistency, page order, code-font coverage,
      table row widths
- [x] Agent pass: image input for harness providers, the provider setting,
      the wording check with its own tests, figure boxes cropped from the
      PDF, recorded edits replayed on re-extract
- [x] Server and CLI: `corvus book extract` (staging under
      `<data dir>/ingest/`), `book add` keeping open flags with the book,
      `origin: pdf` with the PDF in `original/`
- [x] Web: flagged blocks marked in the Reader, with the page image and the
      agent's diff; fix by editing, asking the agent or accepting; fixes saved
      as overrides, applied with block ids kept and replayed on re-extract
- [x] Done-test diff script against `sysprog-book`
- [x] Held-out PDF through extract, add and fixing its flags: Kafka's _The
      Metamorphosis_ (InfoBooks), 84 pages in 3 chapters, extracted in 23 s
      and added in 0.7 s with 2 flags, both settled with "It's right" in a
      tap each. It needed chapters without sections
      ([ADR-0017](adrs/0017-chapters-without-sections.md)) and an escaped
      dash at a paragraph's start
- [x] Tests, `docs/design.md`, `docs/vision.md` (the PDF non-goal),
      AGENTS.md (Python's scope, the `ingest/` writer), parking-lot entry
      removed
- [x] Done test checked

### Milestone 13: Books from PDFs in the web app

Decision in [ADR-0018](adrs/0018-books-from-pdfs-in-the-web-app.md).
A PDF uploaded from Add source becomes a book without the CLI: chapters are
proposed from the outline and corrected by page range, extraction runs in the
background with its progress shown, and the book opens in the Reader with
its flags. A chapter of a PDF book can be extracted again from the Reader.

**Done test:** on the copy server, from a phone-width browser, upload the
Metamorphosis PDF, set its three chapters by page range (4–30, 31–58,
59–87), add it to a new notebook, and fix or accept its flags in the Reader,
all without the CLI. A reload during extraction finds the job still running.
Then re-extract one chapter from the UI, and confirm that a fix and the block
ids survive it.

- [x] ADR-0018 and this milestone; the author's OK on its decisions
- [x] Extractor: `outline`, `extract --chapters`, progress lines
- [x] Server: job state in `job.json`, the one-at-a-time runner with
      progress, cancel and restart handling, page images, re-extract jobs,
      7-day cleanup
- [x] HTTP: upload (100 MB), job, chapters and options, extract, cancel,
      add (new notebook too), delete, re-extract
- [x] Web: "Book from a PDF" in Add source, the job page (chapter review
      with page images, agent option, progress, add), the Reader opening
      after
- [x] Web: re-extract from the Reader's contents, unfinished jobs in Add
      source
- [x] Tests, `docs/design.md`, `docs/ui.md` and `docs/ui/pdf.md`
- [x] Done test checked 2026-12-01 on the copy server at 390px, without
      the CLI: the PDF uploaded, its outline's five junk chapters cut to
      three set by page range (4–30, 31–58, 59–87), extracted in 22 s with
      2 flags (the same as the CLI), still running after a reload, added to
      a new notebook, its flags settled in the Reader (one fixed, one
      accepted). Chapter III extracted again from the Reader kept all 72
      block ids, byte-identical files and the fix; the fixed block's flag
      went with the replayed fix, the accepted one stayed accepted

## Built without a milestone

After v1: Codex, Gemini and Grok harness providers with a provider picker,
stale-provenance flags on artifacts, shuffled and missed-only retakes, a
rendered Markdown view in the file viewer, files opening in the rail
([ADR-0007](adrs/0007-files-open-in-the-rail.md)), and TanStack Router for the
web app's routes ([ADR-0009](adrs/0009-tanstack-router.md)).

## Done

### Milestone 10: Books and asides ✅

Decision in [ADR-0013](adrs/0013-books-and-asides.md). Chapter 6 is read as
the book itself: `corvus book add` splits the transcription into sections with
a marker above each block (joining back to the original byte for byte), the
Reader reads a section at a time with printed page numbers and figures, and
the rail's book row expands to chapters. Corvus's additions are asides under
their blocks: the guide's 18 explorer placements (with presets from the
passages) and ten updates newer than the book. `--replace` keeps block ids and
marks asides on changed passages stale. The guide kind is gone.

Done test passed 2026-11-29 on a phone and against the real data dir: the
book's contents page and sections, the disk-geometry aside opening on blocks
and turning by touch, every explorer aside at 390px, an unknown explorer as one
line, a `--replace` with one paragraph edited marking only that aside stale,
`original/` identical to the study repo with the reading copy joining back to
it, and no guide left.

### Milestone 5: Sources in the rail ✅

Decision in [ADR-0005](adrs/0005-sources-rail-thread-switcher.md). Source
trees with git change marks in the rail, a chat switcher in the top bar, and
collapsible Sources and Chats rail sections.

Done test passed 2026-11-28 against the study repo: the rail shows `sysprog` as a
git source with its branch and HEAD, an edited file gets its `M` mark within the
status poll, both sections share the rail on a laptop, and the phone drawer opens
one at a time.

### Milestone 4: Web restructure ✅

Decisions in [ADR-0004](adrs/0004-web-app-structure.md). Feature folders,
TanStack Query, zustand stores, `*.logic.ts` splits, co-located CSS in cascade
layers, and Vitest browser tests.

Done test passed 2026-11-28 against a database copy on 4322/5174: click list
verified at 1440, 1000, and 390px in light and dark; `App.tsx` is 20 lines;
`styles.css` is removed with every co-located stylesheet under 500 lines and
zero computed-style diffs across all 88 snapshots; Vitest unit and Playwright
browser tests cover shell layout/focus/Esc, chat streaming, study flows, and
file line selection.

### Milestone 3: Quizzes and flashcards ✅

`save_quiz` / `save_flashcards` tools with zod schemas (the agent resolves the
scope), provenance per artifact, Library and Review views, stored attempts.
Review later became a phone-first study mode: one question or card at a time,
a results review, and runs that survive a reload.

Done test ("quiz me on this week's chapter 6 work" gives grounded questions
with working citations) passed 2026-11-27 in the web UI with Claude Code on
haiku: 7 questions, all 9 citations valid
([results](../evals/results/2026-11-27-m3-quiz.md)).

### Milestone 2: Agent chat ✅

- **2a, CLI:** shared tool definitions, `corvus mcp`, the provider interface,
  the Claude Code harness with recorded-output tests, the workspace digest,
  stored threads (`corvus chat`, `ask`, `threads`) and `corvus eval`
  (research in [research/t3code-providers.md](research/t3code-providers.md)).
- **2b, web UI:** `corvus serve` (Hono, SSE turns, live watchers) and
  `apps/web` with Chat, the file panel and Sources (direction in
  [ui.md](ui.md)). A model picker with Claude Code's live model list, effort
  and fast mode came after.

Done test passed 2026-11-27 with Claude Code and no API key: 11 of 11 graded
eval questions cited the right files
([results](../evals/results/2026-11-27-m2-claude-code.md)), and a new chat
brought up the latest session unprompted. The web UI's test (stream a chat,
open a cited ref, add a source) passed the same day.

### Milestone 1: Sources, index and tools from a CLI ✅

Store and migrations, git and folder sources with path safety, Markdown and
code chunkers, FTS5 search with incremental re-index, the watcher, and the
`corvus source|index|search|read|changes` commands. Search eval
[results](../evals/results/2026-11-27-m1-search.md).

Done test passed 2026-11-27: with `corvus watch` running, a new file in the
study repo was searchable about 0.4 s after it was written, edits and deletes
likewise.

### Milestone 0: Foundations ✅

Vision, design, roadmap, parking lot, ADRs, the first eval set, and workspace
tooling (pnpm, TypeScript, Biome, `pnpm check`).
