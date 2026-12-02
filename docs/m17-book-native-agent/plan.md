# Milestone 17: Book-Native Agent Context, Navigation & Study Flows

## Goal

Make the chat agent feel like a tutor sitting right beside you with the same
book open: effortless chapter/section navigation, full visibility into your
reading position and tagged paragraphs, source-aware prompts and instructions,
and clean book search without TOC noise.

## Why Now

Even after M14–M16 make books clean and interactive in the UI, the agent layer
still reflects Corvus's original git-repo-only assumptions:

- `bookDigest` tells the agent to inspect `book.yaml` (which is 85 KB on a
  22-chapter book and overflows `read()`'s 24 KB limit).
- The agent has no tool to read your tagged paragraphs, highlights, or personal
  notes, and doesn't know what section you currently have open in the Reader.
- `ChatEmpty.tsx` suggests `"Review my latest code"` and `"What did I do this
  week?"` even in a book-only notebook.
- `AGENT_INSTRUCTIONS` tells the agent to prefer git work files over book text.
- Generated `## Contents` link lists in `00-front.md` clutter FTS5 search
  results ahead of real prose.

---

## Plan

### 1. Book- & Annotation-Aware Agent Tools (`apps/server/src/agent/tools.ts`)

- **Add `book_toc(source, chapter?)` tool:**
  - Without `chapter`: returns book title, author, total chapters, current
    reading progress (from `reading_progress`), and a compact numbered list of
    all chapters with printed page ranges and section counts.
  - With `chapter` (e.g. `"ch06"`): returns that chapter's sections with exact
    refs (`book:ch06/03-filesystem-structure.md`), titles, printed page ranges,
    and counts of open annotations/asides.
  - Removes any need for the agent to read raw `book.yaml` or `00-front.md`.
- **Add `list_annotations(source?, tag?, chapter?, limit?)` tool:**
  - Returns the learner's tagged paragraphs and notes in the current notebook,
    each with its exact block ref (`source:path#b<id>`), tags, quoted text,
    personal note, and surrounding heading.
  - Enables natural study requests: _"Quiz me on everything I tagged `confused`
    in Chapters 1–4"_, _"Summarize my `key` highlights from Chapter 6"_, or
    _"Build an explorer for the passage I noted about `errno`."_
- **Enhance `sources()` tool output:**
  - For `book` sources, show title, chapter count, and current reading
    position so the agent immediately knows what books exist in the notebook.

### 2. Active Reading Context & Compact Book Digest (`apps/server/src/agent/digest.ts`, `apps/server/src/chat/turn.ts`)

- **Trim `bookDigest` for large books:**
  - Keep the system-prompt digest crisp: title, author, chapter count, where
    the learner last read (from `reading_progress`), tag summary (e.g.
    `12 tagged passages: confused (5), key (7)`), and point the agent to
    `book_toc` for the full chapter/section outline instead of dumping 22+
    verbose lines on every single turn.
- **Pass live Reader context on chat turns:**
  - Accept an optional `readingContext?: { bookId: string; chapter: string; section?: string; blockId?: string; quote?: string }`
    on `POST /api/threads/:id/messages`.
  - When present (for example when chatting from the Reader's side-panel),
    inject a compact `Currently reading` header into the turn context (book
    title, chapter, section ref, and attached block/quote) so _"explain this
    paragraph"_ or _"give me a quick check on what I just read"_ works with
    zero copy-pasting.

### 3. Source-Aware Chat UX & System Prompt (`apps/server/src/agent/prompt.ts`, `apps/web/src/features/chat/ChatEmpty.tsx`)

- **Rewrite `AGENT_INSTRUCTIONS` (`prompt.ts`):**
  - Frame Corvus as a general local study companion over **books/PDFs, notes,
    and live git repositories**.
  - Teach the agent when to use `book_toc`, `list_annotations`, and
    `pin_aside`, and remove the blanket _"prefer learner's own work over book
    text"_ bias when the notebook is book-focused or the question is about a
    book.
- **Source-aware `ChatEmpty.tsx`:**
  - Inspect the notebook's sources (`hasGit`, `hasBook`, `hasAnnotations`) and
    tailor the heading and suggested prompt chips:
    - _Book-only notebook:_ `"Ask about your book, tagged passages, or request an explorer."` with chips like `"Walk me through Chapter 1"`, `"Quiz me on what I've read so far"`, `"Review my tagged passages"`, `"Build an interactive explorer for a hard concept"`.
    - _Git + Book notebook:_ blend repo and book suggestions cleanly.
    - _Git-only notebook:_ keep the existing repo-focused prompts.

### 4. Search & Index Hygiene (`apps/server/src/index/chunk.ts`, `apps/server/src/sources/books.ts`)

- Exclude the auto-generated `## Contents` bullet list inside `chNN/00-front.md`
  from FTS5 indexing (keep the chapter opening prose indexed), so searches
  like `"pipe FIFO"` rank actual chapter prose instead of TOC link lists.
- Add a small regression test confirming TOC-list lines don't crowd out real
  book sections in search results.

---

## Verification / Done Test

1. Open a book-only notebook and verify `ChatEmpty` shows book-appropriate
   heading and prompts (zero git/code wording).
2. In `My notebook` with `system-programming-in-linux`, open a section in the
   Reader, tag 2–3 paragraphs with `confused`, open the side-chat (using
   Gemini Flash or Grok), and run:
   - _"What am I reading right now? Give me a 3-bullet intuition check."_
     → Agent knows the exact open section without being told its path.
   - _"Quiz me on the paragraphs I tagged `confused`."_
     → Agent calls `list_annotations(tag: "confused")`, reads those blocks,
     and saves a grounded quiz citing those exact `#b<id>` refs.
   - _"Build an interactive explorer for this section and pin it to the first
     paragraph."_
     → Agent builds an explorer with `render_explorer`, pins it with
     `pin_aside`, and it appears live under the paragraph in the Reader.
3. Run `search("pipe FIFO")` against `system-programming-in-linux` and confirm
   actual prose sections outrank `ch13/00-front.md` TOC links.
4. `pnpm check` passes.
