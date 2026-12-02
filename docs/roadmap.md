# Roadmap

Open milestones live in their own folder under `docs/` and are deleted once
done, with lasting changes folded into [design.md](design.md) and
[ui.md](ui.md). Unscheduled ideas live in [parking-lot.md](parking-lot.md).

## Current focus: The PDF-to-Study Loop

Turn Corvus into a complete local NotebookLM++ study harness: drop any PDF
book or document into a notebook, get a clean Markdown book quickly, read it
with a live chat beside you, tag and annotate paragraphs, and pin agent-built
explorers and answers directly back onto the book.

Milestones 14–17 delivered it; no milestone is open now.

---

## Shipped foundation (Milestones 0–17)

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
- **Book-native agent (M17):** `book_toc` and `list_annotations` tools, a
  few-line book digest with where the learner last read and what they tagged,
  the Reader's place sent with side-chat turns, prompts and instructions that
  fit the notebook's mix of books, documents and repositories, and contents
  lists kept out of search. Checked live with Grok on _System Programming in
  Linux_: it named the open section unprompted, quizzed the three `confused`
  paragraphs through `list_annotations`, and built and pinned an explorer.
