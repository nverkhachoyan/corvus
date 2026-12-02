# Milestone 16: Active Reader — Side-by-Side Chat, Tagging & Synced Progress

## Goal

Turn the Reader from a passive Markdown viewer into an active study workspace:
read a book on the left while chatting with the agent on the right, highlight
and tag any paragraph with personal notes, trigger an interactive explorer
directly from a passage, and sync reading progress across devices in SQLite.

## Why Now

Today:

- Clicking **Ask** in `BookSection.tsx` navigates _away_ from the Reader to a
  blank Chat view, destroying reading flow.
- Every block in the Reader already carries a stable `data-block="b7f3a2c"` ID,
  yet paragraphs are completely inert — you cannot highlight, tag, note, or
  ask about a specific paragraph.
- Reading progress lives only in browser `localStorage`, so desktop and phone
  diverge and the server/agent have no idea where you are in the book.

---

## Plan

### 1. Database & Server API (`apps/server/src/`)

- **Migration `0016-annotations-and-progress.sql`:**
  - `annotations` table:

    ```sql
    id          TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
    source_id   TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    path        TEXT NOT NULL,
    block_id    TEXT NOT NULL,
    block_hash  TEXT NOT NULL,
    quote       TEXT,            -- optional selected substring inside the block
    tags_json   TEXT NOT NULL,   -- JSON string[] e.g. ["confused", "revisit"]
    note        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
    ```

    Indexed on `(notebook_id, source_id, path)` and `(source_id, block_id)`.
  - `reading_progress` table:

    ```sql
    notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
    book_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    chapter     TEXT NOT NULL,
    section     TEXT,            -- section file path or slug
    block_id    TEXT,            -- top visible block id
    scroll_y    INTEGER NOT NULL DEFAULT 0,
    visited_json TEXT NOT NULL DEFAULT '[]',
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (book_id, chapter)
    ```

- **Server module `apps/server/src/annotations.ts`:**
  - CRUD helpers: `listAnnotations(db, notebookId, filters?: { sourceId?, chapter?, path?, tag? })`,
    `createAnnotation`, `updateAnnotation`, `deleteAnnotation`, `listTags(db, notebookId)`.
  - Staleness/re-pinning: reuses the exact same `block_id` stability as
    `asides` (`--replace` LCS matching keeps block IDs intact; `overrideBlock`
    repins hashes).
- **HTTP routes (`apps/server/src/http/app.ts`):**
  - `GET /api/notebooks/:nb/annotations` (query params: `source`, `chapter`, `path`, `tag`)
  - `POST /api/notebooks/:nb/annotations`
  - `PATCH /api/annotations/:id`
  - `DELETE /api/annotations/:id`
  - `GET /api/notebooks/:nb/books/:bookId/progress`
  - `PUT /api/notebooks/:nb/books/:bookId/progress/:chapter`

### 2. Side-by-Side Study Companion Panel in the Reader (`apps/web/src/app/`, `apps/web/src/features/reader/`)

- **Enable the right panel on the Reader route:**
  - Update `hasLibraryPanel` / `Shell.tsx` so the right panel is available on
    `view === 'book'` as a **Study Companion** panel with three compact tabs:
    - **Chat** (embedded `ChatView` bound to a sticky companion thread ID in
      `layout.ts` state, plus a compact chat switcher / New chat button in the
      panel header — stays open and live as you navigate between sections!)
    - **Notes** (all tagged/annotated paragraphs in this chapter or book,
      filterable by tag; clicking one scrolls directly to that block)
    - **Library** (quizzes, flashcards, and saved explorers for this notebook)
  - On narrow screens / mobile (`< 1100px`), the Study Companion opens as a
    slide-over drawer / bottom sheet without unmounting the Reader or losing
    scroll position.
- **In-place navigation from side-chat citations:**
  - When the user is in the Reader and clicks a book ref chip in the side-chat
    pointing to the open book, scroll/navigate the Reader directly to that
    section + block without closing the side-chat.

### 3. Paragraph & Text-Selection Actions in the Reader (`apps/web/src/features/reader/`)

- **Per-block interaction (`BlockActions`):**
  - Hovering a block on desktop (or tapping a quiet margin dot / tapping a
    paragraph on touch) reveals a lightweight action menu for that `data-block`:
    1. **Ask** — opens the side-chat (if closed) and attaches a structured
       context chip (`p. 42 · #b7f3a2c` + short quote) to the composer without
       polluting the text box with raw backtick paths.
    2. **Tag / Note** — opens a compact inline popover right below the block:
       one-tap preset chips (`key`, `confused`, `revisit`, `question`) + free
       custom tag input + optional short Markdown note.
    3. **Explore** — opens the side-chat and pre-fills (or sends) a focused
       request to build an interactive explorer for that exact block.
    4. **View PDF** — opens the on-demand PDF page preview modal from M14 for
       that block's PDF page.
- **Text-selection floating toolbar:**
  - Selecting text inside `.book-body` resolves the containing `[data-block]`
    and shows a minimal floating bar (`Ask`, `Highlight & Tag`, `Explore`) that
    captures the exact selected `quote` alongside the `blockId`.
- **Visual rendering of tagged/annotated blocks:**
  - Blocks with tags or notes get a subtle left-margin accent bar and quiet
    tag chips under (or in the margin of) the block. Clicking a chip opens the
    inline note editor; if a `quote` is present, highlight it softly in the
    paragraph.

### 4. Structured Reading Context Chips in Chat Composer (`apps/web/src/features/chat/`)

- Upgrade `draft.ts` and `Composer.tsx` so attachments/context passed from the
  Reader (`{ ref, label, quote? }`) render as removable pill chips above the
  textarea rather than raw markdown strings.
- When sent, include the structured context cleanly in the prompt (and pass it
  to the server turn metadata for M17).

### 5. Synced Reading Progress (`apps/web/src/features/reader/progress.ts`)

- Replace `localStorage`-only progress with TanStack Query hooks backed by
  `GET/PUT /api/notebooks/:nb/books/:bookId/progress` (debounced on scroll +
  updated on section open), keeping optimistic local state so scrolling feels
  instant.

---

## Verification / Done Test

1. Open a section of `System Programming in Linux` in the Reader on desktop
   width (`1440px`) and phone width (`390px`).
2. Click a paragraph's **Ask** action (and test selecting a sentence inside a
   paragraph):
   - Side-chat opens right beside the Reader (sheet on phone) with a clean
     context chip showing the passage/page.
   - Sending a question answers in place without losing the Reader's scroll
     position; clicking a cited ref in the answer highlights the block in the
     Reader.
3. Tag two paragraphs (`confused` and `key`) and add a personal note to one:
   - Reload the page: tags, note, and highlight persist from SQLite.
   - Open the **Notes** tab in the right panel, filter by `confused`, and
     click the entry to jump straight to that paragraph.
4. Scroll halfway down a section, reload (or open in a second browser window),
   and confirm the book resumes at the saved section and scroll position from
   SQLite.
5. `pnpm check` passes (including new unit + browser tests for annotations,
   side-chat layout, and selection actions).
