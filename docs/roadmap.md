# Roadmap

Open milestones live in their own folder under `docs/` and are deleted once
done, with lasting changes folded into [design.md](design.md) and
[ui.md](ui.md). Unscheduled ideas live in [parking-lot.md](parking-lot.md).

## Current focus: The PDF-to-Study Loop

Turn Corvus into a complete local NotebookLM++ study harness: drop any PDF
book or document into a notebook, get a clean Markdown book quickly, read it
with a live chat beside you, tag and annotate paragraphs, and pin agent-built
explorers and answers directly back onto the book.

### Milestone 14: Clean, fast, resilient PDF-to-book pipeline

Working plan: [m14-clean-pdf-ingest/plan.md](m14-clean-pdf-ingest/plan.md)

Fix the real-world extraction, storage, and UX bottlenecks uncovered on
_System Programming in Linux_ (964 pages): matrix-scaled headings (`ch02`),
human chapter titles, shaded sidebar boxes, dictionary hyphenation, fail-fast
multi-provider agent passes (Gemini/Grok ACP image support), O(N) batch book
writes, streamlined 1-click upload, and on-demand PDF page peeking on any
block.

- [ ] Extractor: rendered font-size scaling, human chapter titles, sidebar
      callout preservation, dictionary hyphenation, PDF metadata extraction
- [ ] Agent pass: fail fast on quota/auth/provider errors; add `complete()`
      image support to Gemini/Grok ACP providers; allow fixing false figure
      crops
- [ ] Storage: batch `addBookChapters()` and chapter-scoped `overrideBlock()`
- [ ] Web: fast-path upload (optional author, auto slug, progressive chapter
      review), quiet flags toggle, on-demand PDF page viewer for any block
- [ ] Done test checked on `System Programming in Linux.pdf`

### Milestone 15: Drop the hard-coded catalog; unify explorers and asides

Working plan:
[m15-unified-explorers-and-asides/plan.md](m15-unified-explorers-and-asides/plan.md)

Delete the hand-coded Chapter 6 explorer catalog and all catalog-only wiring.
Make agent-built sandboxed explorers first-class across the whole app:
pinnable onto any book block as an aside, surfaced in the Library, and
creatable from both the UI and agent tools.

- [ ] Delete `packages/shared/src/explorers.ts`, `apps/web/src/features/explorers/`,
      and legacy catalog-only tests/fixtures
- [ ] DB migration: replace catalog `explorer_json` on `asides` with
      `explorer_id` + `source_thread_id`; drop legacy catalog asides
- [ ] Reader: render built explorers inside `Aside.tsx` via `ExplorerFrame`
- [ ] Chat & API: `POST /api/notebooks/:nb/books/:id/asides`, `DELETE /api/asides/:id`,
      one-click "Pin to book" on chat answers and built explorers, and
      `pin_aside` agent tool
- [ ] Library: list saved built explorers alongside quizzes and flashcards
- [ ] Done test checked

### Milestone 16: Active Reader — side-by-side chat, tagging, and synced progress

Working plan:
[m16-reader-study-workspace/plan.md](m16-reader-study-workspace/plan.md)

Stop kicking the reader out of the book to ask a question. Put a live study
companion panel beside the Reader, make every paragraph (`data-block`)
interactive with Ask / Tag / Note / Build Explorer / View PDF actions, and
move reading progress from `localStorage` into SQLite.

- [ ] Server & DB: `annotations` and `reading_progress` tables, migrations,
      CRUD APIs, and block-ID preservation across chapter re-extraction
- [ ] Reader layout: toggleable side-by-side Study Companion panel
      (`Chat | Notes | Library`) on desktop and sheet on mobile, keeping book
      scroll intact
- [ ] Reader interactions: per-block action gutter + text-selection popover
      (`Ask`, `Tag / Note`, `Explore`, `View PDF page`)
- [ ] Context chips in chat composer (`Section · p. N · #block` + quote) and
      in-place Reader scrolling when clicking book citations in side-chat
- [ ] Notes & Tags view: filter/jump by tag across a book or notebook
- [ ] Done test checked

### Milestone 17: Book-native agent context, navigation, and study flows

Working plan: [m17-book-native-agent/plan.md](m17-book-native-agent/plan.md)

Make the chat agent feel like a tutor reading the exact same book beside you:
clean TOC navigation, visibility into your tags/notes and reading position,
source-aware empty states and prompts, and cleaner FTS indexing.

- [ ] Agent tools: `book_toc(source, chapter?)` and
      `list_annotations(source?, tag?, chapter?)`
- [ ] Turn context: pass active Reader location (book, chapter, section,
      attached block/quote) and trim `bookDigest` for large books
- [ ] Source-aware UX: adapt `ChatEmpty` prompts and `AGENT_INSTRUCTIONS` to
      the notebook's actual source mix (books, uploaded files, git repos)
- [ ] Index hygiene: exclude generated `## Contents` link lists from FTS5
      chunks so search lands on prose
- [ ] Done test checked

---

## Shipped foundation (Milestones 0–13)

- **Core platform (M0–M5, M8):** Node + SQLite (`node:sqlite` + FTS5 trigram)
  server, local git/folder/uploaded-file sources, incremental chokidar
  indexing, harness providers (Claude Code, Codex, Gemini, Grok) over
  `corvus mcp`, quizzes and flashcards with provenance, TanStack Router +
  React 19 web UI, and multi-notebook workspaces.
- **Books, PDFs & Built Explorers (M10–M13):** Markdown book sources with
  stable block IDs (`#b<id>`), the Reader, `tools/pdf-extract/` (pypdfium2 +
  Heron ONNX), web PDF upload + background extraction, and sandboxed
  agent-built interactive explorers (`render_explorer` + `/kit/`).
