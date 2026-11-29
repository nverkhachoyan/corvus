# Roadmap

Each milestone ends with a **done test** that is checked by hand against the
real study repo. A milestone is not done until its test passes.

## Milestone 0: Foundations ✅

- [x] Vision, design, roadmap, parking lot, ADRs
- [x] First eval question set
- [x] Workspace tooling: pnpm, TypeScript, Biome, `pnpm check`

## Milestone 1: Sources, index and tools from a CLI ✅

**Done test:** from a terminal, `search` and `read` return correct, current
results for the study repo, including a file edited seconds earlier, and
`recent_changes` matches `git log`/`git status`.

Agenda (one commit or a few per item):

- [x] `store/`: open `data/corvus.db`, migration runner, first migration
- [x] `sources/`: refs, path safety, folder source, tests
- [x] `sources/`: git source (`list`, `read`, `version`, `changesSince`), tests
      against a temporary repo
- [x] `index/`: Markdown and code chunkers, tests
- [x] `index/`: FTS5 indexing, search, incremental re-index by version
- [x] watcher: re-index changed paths live; catch-up scan on startup
- [x] CLI: `corvus source add|list`, `corvus index`, `corvus search`,
      `corvus read`, `corvus changes`
- [x] Run the search side of `evals/sysprog.yaml` by hand; record results
      ([results](../evals/results/2026-11-27-m1-search.md))

Done test passed 2026-11-27: with `corvus watch` running, a new file in the study
repo was searchable about 0.4 s after it was written, edits and deletes likewise.

## Milestone 2: Agent chat ✅

**Done test:** most eval questions cite the right files, and a new chat
mentions the latest work without being asked, using Claude Code with no API
key.

### 2a: Tools, MCP server, first harness (CLI only) ✅

- [x] `agent/tools.ts`: shared tool definitions
- [x] `corvus mcp`: stdio MCP server with live index
- [x] Research how T3 Code drives provider CLIs (`docs/research/`)
- [x] Provider interface, normalized events, `corvus providers` detection
- [x] Claude Code harness provider with recorded-output tests
- [x] Workspace digest (system prompt comes with the provider)
- [x] Threads and messages stored; `corvus chat`, `ask` and `threads` in the terminal
- [x] Eval runner (`corvus eval`): ask each question, check the cited refs

Done test passed 2026-11-27 with Claude Code: 11 of 11 graded eval questions
([results](../evals/results/2026-11-27-m2-claude-code.md)), and a new chat
brought up the latest session unprompted.

### 2b: Web UI ✅

Direction in [ui.md](ui.md). API contract in `packages/shared`.

- [x] `corvus serve`: HTTP API (Hono) with SSE chat turns, live watchers, serves
      the web build on 127.0.0.1
- [x] `apps/web` (React + Vite): shell, Chat view with streaming and ref chips,
      file view panel with highlighted lines
- [x] Sources view: list, add, re-index, remove

**Done test:** from a browser over an SSH tunnel, start a chat, watch the answer
stream, click a cited ref and see the highlighted lines, and add a source.

Passed 2026-11-27 on the author's laptop (`corvus serve` run locally rather than
on the VM): chats stream and cited refs open in the file panel. Adding a source
from the UI was tried by hand during milestone 3.

Refinements done afterwards: the answering model is shown on each answer, and a
model picker uses Claude Code's live model list (read from its startup
handshake, so Default shows what it resolves to). There is also an effort
picker and a fast-mode toggle.

## Milestone 3: Quizzes and flashcards ✅

**Done test:** "quiz me on this week's chapter 6 work" produces questions
grounded in the actual exercises, with working citations.

- [x] Scope resolution, quiz and flashcard generators with zod schemas
      (`save_quiz` / `save_flashcards` tools; the agent resolves the scope)
- [x] Provenance recorded per artifact (the version of each cited file, taken
      when it is saved)
- [x] Library and Review views; quiz attempts stored

Done test passed 2026-11-27 in the web UI with Claude Code on haiku: a 7-question
quiz grounded in the learner's chapter 6 notes, all 9 citations valid
([results](../evals/results/2026-11-27-m3-quiz.md)). Adding a source from the UI
was also tried by hand; this fixed `~/` paths, relative paths and file paths.

Refinements done afterwards: Review became a focused study mode built for a
phone: one question or card at a time, answers checked as you go, a results
review, and runs that survive a reload.

## After v1

v1 is complete and no milestone is open. Features the author asks for are built
directly; a large one gets a milestone here first, with a done test. Candidates
are in the [parking lot](parking-lot.md).

Built since v1 without a milestone: Codex, Gemini and Grok harness providers
with a provider picker, stale-provenance flags on artifacts, shuffled and
missed-only retakes, and a rendered Markdown view in the file viewer.

## Milestone 4: Web restructure ✅

Plan in [plans/web-restructure.md](plans/web-restructure.md), decisions in
[ADR-0004](adrs/0004-web-app-structure.md).

**Done test:** the click list in `docs/plans/web-restructure.md` passes at 1440,
1000 and 390px in light and dark, `App.tsx` is under 100 lines, `styles.css` is
gone, and browser tests cover the shell, chat streaming, study and file
selection.

- [x] Phase A: docs and tests before refactoring
- [x] Phase B: folder layout (`app/`, `api/`, `features/`, `ui/`)
- [x] Phase C: server data on TanStack Query
- [x] Phase D: UI state in zustand stores and split shell
- [x] Phase E: large components and `*.logic.ts` splits
- [x] Phase F: co-located feature CSS in cascade layers; remove `styles.css`
- [x] Phase G: update `docs/design.md` and `docs/ui.md` and verify done test

Done test passed 2026-11-28 against a database copy on 4322/5174: click list
verified at 1440, 1000, and 390px in light and dark; `App.tsx` is 20 lines;
`styles.css` is removed with every co-located stylesheet under 500 lines and
zero computed-style diffs across all 88 snapshots; Vitest unit and Playwright
browser tests cover shell layout/focus/Esc, chat streaming, study flows, and
file line selection.

## Milestone 5: Sources in the rail

Plan in [plans/source-rail.md](plans/source-rail.md), decision in
[ADR-0005](adrs/0005-sources-rail-thread-switcher.md).

**Done test:** the done test in `docs/plans/source-rail.md` passes at 1440,
1000 and 390px in light and dark against the real study repo.

- [x] Plan, ADR-0005 and this milestone
- [x] Server: uncommitted paths on `SourceDto.git`
- [x] Web: source tree in the rail, each kind clearly marked
- [x] Web: thread switcher in the top bar
- [x] Tests, `docs/ui.md` and `docs/design.md`; done test checked

Done test passed 2026-11-28 against the study repo: the rail shows `sysprog` as a
git source with its branch and HEAD, an edited file gets its `M` mark within the
status poll, both sections share the rail on a laptop, and the phone drawer opens
one at a time.

## Milestone 6: Uploaded Markdown sources

Decision in [ADR-0006](adrs/0006-uploaded-files-as-sources.md).

**Done test:** from a phone over the tunnel, upload two Markdown files in the
Add source dialog; each becomes a `file` source with its own row in the rail,
opens in the file viewer, and a chat answer cites one of them. Removing one
deletes its copy under `data/uploads/`.

- [x] ADR-0006 and this milestone
- [x] Server: `file` source kind, upload endpoint, copies under `data/uploads/`
- [x] Web: Upload files in the Add source dialog and on the Sources page
- [x] Web: `file` sources in the rail and the Sources table
- [ ] Tests, `docs/ui.md` and `docs/design.md`; done test checked

## Milestone 7: Read chapter 6 in Corvus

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
