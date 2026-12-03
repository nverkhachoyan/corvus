# Vision

## Overview

Corvus is a local study app designed for combining **reference material** (PDF
textbooks, papers, manuals) with **active work** (notes, code, and exercises in
a local git repository). Everything is organized into named notebooks:

- **PDF books converted to Markdown:** read in Corvus's Reader with stable block
  IDs for tagging paragraphs, taking notes, asking questions beside the text,
  and viewing original PDF pages on demand.
- **Live local git repositories, folders, and uploaded files:** read directly
  from disk so the agent sees uncommitted work and recent commits.
- **Grounded agent chat:** available standalone and beside the Reader or Review,
  backed by installed local agent CLIs (Claude Code, Codex, Gemini, Grok) with
  read-only source tools and exact citations.
- **Interactive explorers:** agent-built HTML/JS pages rendered in sandboxed
  iframes (sliders, 2D/3D plots, simulations) that live in chat, in the Library,
  or pinned onto a book passage.
- **Quizzes and flashcards:** generated from any scope (a chapter, tagged
  passages, or recent repo changes) with source citations and staleness
  tracking.

Corvus runs locally on your machine and can be accessed over SSH or Tailscale.

## Principles

1. **Read-only sources.** Corvus never writes inside a user's repo or folder.
   Uploaded files, extracted books, annotations, asides, explorers, and
   generated artifacts live under Corvus's own data directory.
2. **Exact citations.** Answers, explorers, quizzes, and flashcards cite
   `source:path#Lstart-end` or `source:path#b<id>`. Missing information should be
   stated explicitly rather than fabricated.
3. **Live context.** Git repositories are read directly from disk, and the agent
   receives context about what you are currently reading, what you tagged, and
   what changed recently.
4. **Simple stack.** One Node process, SQLite (`node:sqlite` + FTS5), plain
   modules, and one isolated Python CLI (`tools/pdf-extract/`) for PDF layout
   extraction. Keep moving parts minimal unless a concrete need requires more.
5. **Focused scope.** Keep the core workflow tight and track future ideas in
   [GitHub Issues](https://github.com/nverkhachoyan/corvus/issues).

## Non-goals

- User accounts, authentication, or multi-user hosting.
- Editing source repository files (Corvus is for studying, not code editing).
- Cloning, pulling, or webhooks for remote git repositories.
- OCR for scanned image-only PDFs (born-digital PDFs first).
- Embeddings or vector search unless lexical FTS5 and agent tools prove
  insufficient.
- Native mobile apps, slide decks, or mind maps.

## Success criteria

- Upload a PDF book or paper and start reading, tagging, and asking questions
  beside it within minutes, without using the CLI.
- Every answer, quiz, flashcard, and explorer cites exact source passages and
  links back to the source or book.
- Corvus works well as a daily hub for reading technical books, working through
  concepts, and reviewing what you learned.
