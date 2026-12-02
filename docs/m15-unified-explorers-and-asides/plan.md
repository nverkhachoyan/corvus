# Milestone 15: Drop the Hard-Coded Catalog; Unify Explorers & Asides

## Goal

Remove the entire hard-coded Chapter 6 explorer catalog and unify **Asides**
and **Built Explorers** into one general system that works for _any_ book or
PDF in _any_ notebook. An interactive explorer built in chat can be pinned
directly onto the book passage it models and browsed in the Library.

## Why Now

Corvus currently maintains two incompatible explorer stacks:

- **Catalog explorers** (`packages/shared/src/explorers.ts` + 17 hand-coded
  React components in `apps/web/src/features/explorers/`): work only in
  Chapter 6 of `sysprog-book`, require CLI YAML (`corvus aside add`), and
  cannot be created for any newly uploaded PDF.
- **Built explorers** (`render_explorer` + sandboxed `ExplorerFrame`): work
  for any topic in any notebook, but stay trapped in chat scrollback — invisible
  in the Reader and invisible in the Library.

Dropping the catalog eliminates thousands of lines of single-chapter code and
lets one clean mechanism power explorers across Chat, the Reader, and the
Library.

---

## Plan

### 1. Delete the hard-coded explorer catalog & legacy Chapter 6 fixtures

- **Remove packages & web code:**
  - Delete `packages/shared/src/explorers.ts` and remove `./explorers` from
    `packages/shared/package.json`.
  - Delete `apps/web/src/features/explorers/` (all 17 Ch6 components, `kit/`,
    `ExplorerMount.tsx`, `registry.ts`, and their tests).
  - Delete `apps/web/src/features/reader/asideExplorers.browser.test.tsx`.
  - Remove catalog explorer types (`ExplorerPreset`, `AsideExplorerDto`) from
    `packages/shared/src/index.ts`.
- **Clean dev data (optional one-time dev cleanup):**
  - Remove legacy `sysprog-book` catalog asides (or drop them automatically in
    the migration below since `system-programming-in-linux` replaces it).

### 2. Unify the `asides` & `explorers` schema (SQLite migration `0015`)

- Update `asides` table via migration `0015-unify-asides-explorers.sql`:
  - Replace `explorer_json` with:
    - `explorer_id TEXT REFERENCES explorers(id) ON DELETE SET NULL`
    - `source_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL`
  - Clear any legacy rows whose only purpose was mounting deleted catalog
    explorers (or migrate text-only asides cleanly with `explorer_id = NULL`).
- Update `AsideDto` in `packages/shared/src/index.ts`:
  - Carry `explorer: { id: string; title: string; caption: string; kitVersion: number } | null`
    (resolved from the `explorers` table) and `sourceThreadId: string | null`.
- Update `apps/server/src/asides.ts`:
  - Remove `checkExplorerPreset` and YAML catalog validation.
  - Add `createAside(db, input)` for single-aside creation from HTTP / agent
    tools: validates the book + block exist, verifies optional `explorerId`
    belongs to the same notebook, records block hash for staleness, and
    inserts the row.
  - Keep CLI `corvus aside list` / `corvus aside remove` (and simplify
    `corvus aside add` to text/outside-link asides without catalog presets, or
    drop YAML batch import if no longer needed).

### 3. Render built explorers inside Reader asides

- Extract `ExplorerFrame` (currently in `apps/web/src/features/chat/explorer/`)
  into a shared feature module (e.g. `apps/web/src/features/explorer/` or
  import directly in `Aside.tsx`).
- In `apps/web/src/features/reader/Aside.tsx`:
  - Replace `<ExplorerMount />` with `<ExplorerFrame explorerId={aside.explorer.id} ... />`.
  - Keep the wide-pane breakout CSS (`aside-explorer`) so an interactive
    explorer pinned to a paragraph can expand nicely on wide desktop viewports.
  - Persist explorer control state via existing `PUT /api/explorers/:id/state`
    so interactive state survives reloads in the Reader just as it does in Chat.
  - Add a subtle `Remove` (trash) button on user/agent-pinned asides in the
    Reader (with confirmation) and a link back to the originating chat thread
    when `sourceThreadId` is set.

### 4. Pin from Chat → Book (HTTP API, UI, and Agent Tool)

- **Server HTTP routes (`apps/server/src/http/app.ts`):**
  - `POST /api/notebooks/:notebookId/books/:bookId/asides` — create an aside
    pinned to `blockId` with `title`, `body`, `kind` (`'explain' | 'update'`),
    optional `explorerId`, and optional `sourceThreadId`.
  - `DELETE /api/asides/:id` — remove an aside.
  - `GET /api/notebooks/:notebookId/explorers` — list all saved built explorers
    in the notebook (with title, caption, cites, pinned aside info, thread id,
    created date).
  - `DELETE /api/explorers/:id` — delete a saved explorer (cascading
    `explorer_id = NULL` on any aside).
- **Chat UI (`apps/web/src/features/chat/`):**
  - On every built explorer card (`ExplorerCard`) and assistant message
    (`MessageActions`) that cites at least one book ref (or when a book exists
    in the notebook), add a **"Pin to book"** action:
    - If a single book block ref is cited, pre-select that book + block
      (one-click confirm with editable title).
    - If multiple refs or only a section/line ref is cited, resolve to the
      nearest block (or let the user pick the cited passage) and pin.
    - Show a quiet `"Pinned to Ch. 6"` badge with a link straight to that block
      in the Reader once pinned.
- **Agent tool (`apps/server/src/agent/tools.ts`):**
  - Add `pin_aside(book, block, title, body, kind?, explorerId?)` so the user
    can ask in chat: _"Attach a concise explanation aside to this paragraph"_
    or _"Build an interactive explorer for `stat()` permissions and pin it to
    this section."_
  - Validate `book`, `block`, and `explorerId` just like `save_quiz` validates
    citations; return the aside ID and Reader location.

### 5. Surface Built Explorers in the Library (`apps/web/src/features/library/`)

- Update `LibraryPanel.tsx` to show **Saved Explorers** alongside Quizzes and
  Flashcards (with simple filter chips: `All`, `Quizzes`, `Cards`, `Explorers`,
  or clean grouped sections).
- Clicking a saved explorer in the Library opens a clean preview/interact
  view (or jumps to its pinned Reader block / originating chat), with actions
  to **Pin to book** or **Delete**.

---

## Verification / Done Test

1. Confirm `packages/shared/src/explorers.ts` and
   `apps/web/src/features/explorers/` are completely gone, and `pnpm check`
   passes with zero broken imports or tests.
2. In a notebook with `system-programming-in-linux`, run a chat (using Gemini
   Flash or Grok, or a browser test against fake API) that builds an explorer
   citing a block in Chapter 1 or Chapter 6.
3. Click **Pin to book** on the explorer card → open that section in the
   Reader → open the Corvus aside under that exact block → verify the
   sandboxed interactive explorer loads, responds to controls, follows
   light/dark theme, and preserves state across a page reload.
4. Verify the explorer appears in the right-hand **Library** panel, can be
   opened from there, and unpinning/deleting cleans up cleanly.
5. Verify `pin_aside` tool works in server unit tests and rejects invalid book
   or block IDs.
