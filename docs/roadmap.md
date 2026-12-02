# Roadmap

Open milestones live in their own folder under `docs/` and are deleted once
done, with lasting changes folded into [design.md](design.md) and
[ui.md](ui.md). Unscheduled ideas live in [parking-lot.md](parking-lot.md).

## Current focus: The PDF-to-Study Loop

Turn Corvus into a complete local NotebookLM++ study harness: drop any PDF
book or document into a notebook, get a clean Markdown book quickly, read it
with a live chat beside you, tag and annotate paragraphs, and pin agent-built
explorers and answers directly back onto the book.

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

## Shipped foundation (Milestones 0–16)

- **Core platform (M0–M5, M8):** Node + SQLite (`node:sqlite` + FTS5 trigram)
  server, local git/folder/uploaded-file sources, incremental chokidar
  indexing, harness providers (Claude Code, Codex, Gemini, Grok) over
  `corvus mcp`, quizzes and flashcards with provenance, TanStack Router +
  React 19 web UI, and multi-notebook workspaces.
- **Books, PDFs & Built Explorers (M10–M13):** Markdown book sources with
  stable block IDs (`#b<id>`), the Reader, `tools/pdf-extract/` (pypdfium2 +
  Heron ONNX), web PDF upload + background extraction, and sandboxed
  agent-built interactive explorers (`render_explorer` + `/kit/`).
- **Clean PDF ingest (M14):** rendered font sizes, human chapter titles,
  sidebar callouts, dictionary hyphenation, a fail-fast agent pass with image
  `complete()` on Gemini and Grok, one-write book creation, a fast-path PDF
  upload, and on-demand PDF page peeks in the Reader. Checked on _System
  Programming in Linux_ (964 pages): chapter 2 splits into its sections, the
  page-4 sidebar is prose, and open flags fell from 87 to 28.
- **Unified explorers and asides (M15):** the hand-coded Chapter 6 explorer
  catalog is gone. Built explorers pin onto any book block as asides (from a
  chat answer, an explorer card, the Library or the `pin_aside` tool), run in
  the Reader in the same sandboxed frame with their saved state, and are
  listed, unpinned and deleted in the Library.
- **Active Reader (M16):** the Reader's study panel (a chat beside the book,
  your notes by tag, the Library), a toolbar on every paragraph and selection
  (Ask, Tag, Explore, PDF page), passages as chips in the composer, tags and
  notes on blocks with quoted words lit, and reading progress kept in SQLite
  so every device resumes in the same place.
