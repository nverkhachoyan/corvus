# Milestone 20: Notebook Home

## Goal

Opening a notebook lands you one tap from your next step. The new chat a
notebook opens on gets a header: the notebook's title, an optional cover
image, a short overview of its sources that the agent writes once and keeps,
and "pick up" rows built from what you've actually done (where you were
reading, what you tagged, what changed in your repo, what's due for review).
NotebookLM is the reference for the shape. The pick-up rows are what make it
Corvus's own.

## Why now

- A notebook opens on an empty chat with four suggestion chips. Everything
  Corvus knows about where you are (reading progress, tags, repo changes,
  quiz attempts) lives one or two views away.
- M18 makes the centre chat the place for the work when nothing else is open.
  Its empty state is the notebook's front door, so it should do more than
  wait for a question.

## Plan

### 1. The header on a new chat (`apps/web/src/features/chat/ChatEmpty.tsx`, `docs/ui/chat.md`)

- An empty, unsaved chat shows the header above the composer, in this order:
  1. **Cover** (only if one was uploaded): a banner card with the notebook's
     title over the image, its height kept modest (about 120px on a phone,
     200px wide) so the rows below stay on the first screen.
  2. **Title and meta** (when there's no cover, the title on its own): the
     notebook's name large, then `3 sources · Created Nov 20, 2026`. There is
     no image or icon by default.
  3. **Overview** (section 3): a few sentences with key terms in bold. Cut to
     three lines on a phone, where a tap opens the rest.
  4. **Pick-up rows** (section 4).
  5. **Suggestion chips** built from the same state (section 4), then the
     composer.
- Once the first message is sent, the header scrolls away with the thread like
  any other content. A saved chat never shows it again. Opening a notebook,
  **New chat** and the notebook's name in the rail all land here.
- A `⋯` beside the title holds **Add cover** / **Change cover** /
  **Remove cover**, **Refresh overview** and M19's **Default model**.

### 2. Cover images (`apps/server/src/notebooks.ts`, `apps/server/src/http/`)

- `POST /api/notebooks/:id/cover` takes one PNG, JPEG or WebP image of 5 MB or
  less. It is kept as `<data dir>/notebooks/<id>/cover.<ext>`, replacing any
  earlier one. `DELETE` removes it, and deleting the notebook removes its
  folder. `GET` serves it with a cache-busting version in its URL.
- This is Corvus's own data under the data dir, not a source, so the
  read-only rule is untouched.
- The home page's notebook rows show a small thumbnail of the cover when there
  is one.

### 3. The overview: written once, kept, refreshed on change (`apps/server/src/notebook-overview.ts`)

- **Input**, built on the server without a chat turn, a few KB per source:
  - a book: title, author and its chapter titles (what `book_toc` returns);
  - a git repository or folder: the README's start, the top-level tree and the
    last few commit subjects;
  - an uploaded file: its start.
- **Writing it:** one `complete()` call (text only) asks for three or four
  plain sentences on what the sources cover together, key terms in `**bold**`,
  nothing that isn't in the input. It goes to the notebook's default model
  (M19's resolution), falling back to the first available provider with
  `complete()` when the default lacks it. When none has it, there's no
  overview and the header works without it.
- **Kept** in a new `notebook_overviews` table: notebook id, text, basis,
  provider, model and time. The basis is the set of source ids plus each
  book's version. It isn't repo file versions, so day-to-day commits don't
  rewrite the overview.
- **Automatic:** opening the home of a notebook that has sources and no
  overview, or one whose basis changed (a source added or removed, a book
  re-extracted), starts a write in the background. Only one runs per notebook.
  While it runs, the old text stays (or a quiet "Writing an overview…" line
  shows) and the new text replaces it when done. **Refresh overview** forces
  a rewrite.
- `GET /api/notebooks/:id/overview` returns the text, whether it's being
  written, and whether it's stale.

### 4. Pick-up rows and suggestions (`GET /api/notebooks/:id/home`)

One endpoint returns what the rows need. Rows with nothing to say are left
out, at most four show, and each is one tap:

- **Continue reading:** the latest `reading_progress`, shown as `Continue:
  Ch. 6 §9 The statx() System Call` with how much of the chapter you've
  opened. Opens the Reader where you left off.
- **Tagged passages:** open marks tagged `confused`, `revisit` or `question`,
  `3 passages tagged #confused`. Opens the Reader's Notes tab on that tag.
- **Repo changes:** per git source with work, `sysprog: 2 uncommitted · 3
  commits this week`. Opens the source in the rail.
- **Review:** a quiz or deck that has never been taken, was last taken more
  than three days ago, or is stale. `Quiz “Ch. 6 (v2)” · last taken 4d ago`.
  Opens Review.

The suggestion chips come from the same state instead of the notebook's
source kinds: "Quiz me on §9" when there's a section in progress, "Explain my
#confused passages" when there are some, "Walk me through my changes in
sysprog" when there are any. When nothing applies, the M17 chips by source
kind are the fallback.

### 5. Docs

- `docs/ui/chat.md`: the empty chat as the notebook home. `docs/ui/home.md`:
  cover thumbnails.
- `docs/design.md`: covers under the data dir, `notebook_overviews` and its
  basis, the home endpoint.

## Notes for the build

- This milestone adds a migration (`notebook_overviews`, plus a cover column
  on `notebooks`). The author's `pnpm dev` applies new migrations to the real
  database on restart. Before the migration file goes into
  `apps/server/src/store/migrations/`, check `ss -ltnp | grep 4321`, back up
  with `VACUUM INTO` under `data/backups/`, and get the author's go-ahead.
  Test the migration on a database copy first.

## Done test

1. Open `My notebook`. The header shows the title, `3 sources · Created …`, an
   overview naming system programming, the book and the repo's exercises, and
   rows for continuing §9, the `#confused` passages, sysprog's changes and an
   unreviewed quiz. Each row opens the right place.
2. Reload and open it again. The overview comes from the database, with no new
   `complete()` call.
3. Add a source. Opening the home again writes a new overview in the
   background while the old one shows. A commit in sysprog doesn't trigger
   one.
4. Upload a cover. The banner shows on the home and a thumbnail on the home
   page's list. Removing it returns to the plain title.
5. With no `complete()` provider available, the header shows everything but
   the overview, with no error.
6. At 390px the title, a three-line overview and the first pick-up rows fit on
   the first screen, and the rows are 44px tap targets.
7. `pnpm check` passes.
