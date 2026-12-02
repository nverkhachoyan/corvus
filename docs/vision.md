# Vision

## The idea

Corvus is a local study harness — the NotebookLM idea, expanded further and run
on your own machine.

Real studying combines two things: **reference material** (PDF textbooks,
papers, manuals) and **active work** (notes, code, exercises in a local git
repository). Corvus brings both into named notebooks:

- **PDFs turned into clean Markdown books** that you read in Corvus's Reader,
  with stable block IDs for tagging paragraphs, taking notes, asking questions
  while reading, and peeking back at the original PDF page whenever needed;
- **live local git repositories and uploaded files** read directly from disk,
  so the agent sees uncommitted work and knows what changed since your last
  session;
- **an agent you can chat with** — both standalone and right beside the book
  you're reading — running through local agent CLIs you already have (Claude
  Code, Codex, Gemini, Grok) with read-only source tools and exact citations;
- **interactive explorers** built on the spot by the agent in sandboxed frames
  (sliders, 2D/3D views, simulations, self-checks) that can live in chat, in
  the Library, or pinned directly onto the book passage they model;
- **quizzes and flashcards** generated from any scope — a chapter, your tagged
  passages, or this week's code — with citations and staleness tracking.

Corvus runs on the learner's own machine (reached locally or over SSH /
Tailscale).

## Principles

1. **Sources stay read-only.** Corvus never writes inside a learner's repo or
   folder. Uploaded files, extracted books, annotations, asides, explorers, and
   artifacts live under Corvus's own data directory.
2. **Grounded, with exact citations.** Answers, explorers, and artifacts cite
   `source:path#Lstart-end` or `source:path#b<id>`. Never invent a citation;
   say plainly when something isn't in the sources.
3. **Fresh and in context.** Git repos are read live from disk, and the study
   agent knows what you are reading, what you tagged, and what you changed.
4. **Boring infrastructure.** One Node process, SQLite (`node:sqlite` + FTS5),
   plain modules, and one isolated Python tool (`tools/pdf-extract/`) for PDF
   layout extraction. Add a layer only when its absence hurts.
5. **Prove before expanding.** Keep the surface tight; unrequested ideas go to
   the [parking lot](parking-lot.md).

## Non-goals

- Accounts, auth, or multi-user hosting. Access is local, over SSH, or over
  Tailscale.
- Editing the learner's repo files. Corvus is a study harness, not a coding
  editor.
- Cloning, pulling, or webhooks for remote git repos.
- OCR for scanned image-only PDFs (for now; born-digital text PDFs first).
- Embeddings or vector search before lexical FTS5 + agent tools prove
  insufficient.
- A native mobile app, slide decks, or mind maps.

## Measures of success

- Drop in a PDF book or paper and start reading, tagging, and asking questions
  beside it within minutes, with zero CLI steps.
- Every question, quiz, flashcard, and interactive explorer cites exact
  passages and stays linked to the book.
- After a week of real study, Corvus is the first place you open to read a
  book, talk through a hard concept, and test yourself.
