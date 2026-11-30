# Milestone 10 working plan: books and asides

Delete this file when the milestone is done ([AGENTS.md](../../AGENTS.md)).
Decision: [ADR-0013](../adrs/0013-books-and-asides.md).

The input is the study repo's transcription,
`/home/nverk/Projects/system-programming/chapters/`. It is read-only. Only
chapter 6 is added (`chapters/06-overview-of-filesystems-and-files.md`, 2659
lines, 13 `##` sections after Contents, 9 figures in `assets/ch06/`, 64 page
markers). No PDF work.

## Order

Slice 1 is the shape end to end: one chapter, one aside, one explorer. The
guide stays readable until the last step, so nothing breaks between commits.

1. Slice 1, server: `book add`, the `book` kind, `/api/books/:id`
2. Slice 1, web: the book in the rail and the Reader
3. Slice 1: asides (table, CLI, Reader) and one disk-geometry aside
4. Explorer presets in the catalog
5. Port chapter 6's explorers and update callouts as asides
6. `--replace`: reuse ids, mark stale
7. Remove guides
8. Docs, done test

## Book on disk

```text
data/books/sysprog-book/
  book.yaml
  original/06-overview-of-filesystems-and-files.md   # byte copy
  ch06/00-front.md                                   # title, source note, contents
  ch06/01-disks-and-disk-partitions.md
  …
  ch06/13-exercises.md
  assets/ch06/figure-6-1.png …
```

`book.yaml`:

```yaml
title: System Programming in Linux
author: Stewart N. Weiss
origin: { kind: transcription, folder: /home/nverk/Projects/system-programming/chapters }
chapters:
  - id: ch06
    title: "Chapter 6: Overview of Filesystems and Files"
    pages: 247–310
    original: { file: original/06-overview-of-filesystems-and-files.md, sha256: … }
    sections:
      - file: ch06/01-disks-and-disk-partitions.md
        slug: disks-and-disk-partitions
        title: Disks and Disk Partitions
        block: b3c91e0 # the heading's id
        pages: 248–250 # from the page markers inside it
        anchors: [disk-geometry, disk-device-drivers, disk-partitioning, book-page-249, …]
```

- Split at each `##` heading. Everything before the first `##` after Contents
  goes in `00-front.md`. Headings and `<a id>` anchors stay where they are.
- A marker line `<!-- b:xxxxxx -->` goes directly before each top-level block
  (paragraph, heading, list, code, table, blockquote, figure paragraph). It
  goes on the line above, with no blank line in between. A CommonMark comment
  block ends on its `-->` line, so the block after it parses unchanged. The
  transcription's own comments (`<!-- source: … -->`) and anchors get no
  marker.
- Id: `b` plus the first six hex digits of sha256(chapter id, normalized
  text, how many times that text has appeared before in the chapter). Add
  hex digits if two ids collide.
- Check before writing: remove the marker lines, join `00-front.md` and the
  sections in order, and the result equals `original/` byte for byte. Every
  id is unique. Every image link resolves inside the book.
- `#anchor` links are left as written. The Reader resolves them through each
  section's `anchors`.

## Server

- `sources/books.ts`:
  - It replaces `guides.ts` as the second writer.
  - `writeBook(booksDir, id, files)` stages the book, then renames it into
    place. `removeBook` deletes it.
  - `createBookSource` is a folder source with fixed roles: every `.md` under
    `chNN/` is `reference`, and `book.yaml` and `original/` aren't indexed.
- `books.ts` (beside `guides.ts`):
  - `parseBookMeta` (zod)
  - `splitChapter(text)` returns the front matter, the sections and their
    blocks
  - `markBlocks`, `stripMarkers`, `readBook(source): BookDto`
  - `addBook(db, { id, folder, chapter, replace })`
  - Logic tests for splitting, markers, the round trip and ids.
- Migration `0011-books.sql`:
  - Rebuild `sources` with `kind IN ('git','folder','file','guide','book')`.
    `guide` is dropped in step 7.
  - Create `asides`: `id`, `notebook_id`, `book_id`, `block_id`, `scope`
    (`paragraph|section|chapter`), `kind` (`explain|update`), `title`,
    `body`, `cites_json` (`[{ref, hash}]`), `outside_json`
    (`[{title, url, by?}]`), `explorer_json` (`{name, preset, sentence}` or
    null), `created_at`, `created_by`.
- `asides.ts`: `addAsides(db, bookId, entries)` checks every entry before it
  writes any:
  - the block exists in the book
  - each cited ref resolves (the citation check quizzes use)
  - the explorer name and preset pass `checkExplorerPreset`, which is
    `checkExplorerBlock` renamed

  It stores each cited block's current text hash. Also `listAsides(db,
  bookId, chapter)` and `removeAside`.
- HTTP:
  - `GET /api/notebooks/:nb/books/:id`: `BookDto`
  - `GET /api/notebooks/:nb/books/:id/asides?chapter=ch06`: `AsideDto[]`,
    each with `stale: boolean`, worked out on read by comparing stored
    hashes with the book's current ones
  - `SourceDto` gets `book: { title, chapters: [{ id, title }] }` in place of
    `guide`
- `registry.ts`: add the `book` kind and its directory. Deleting a source
  removes its book folder and its asides.
- `packages/shared`: `BookDto`, `AsideDto`, and `ExplorerPreset` (string
  values from the catalog's allowed sets).

## CLI

- `corvus book add <id> <folder> --chapter 06 [--title …] [--author …] [--replace]`
- `corvus aside add <book> <file.yaml>`, `corvus aside list <book> [--chapter ch06]`,
  `corvus aside remove <id>`

An aside file:

```yaml
- block: b5d20aa # the paragraph defining tracks, sectors, blocks
  scope: paragraph
  kind: explain
  title: See the geometry
  body: |
    A block is the smallest unit the disk transfers, made of one or more
    sectors on a track ([p. 248](sysprog-book:ch06/01-disks-and-disk-partitions.md#b5d20aa)).
  explorer:
    name: disk-geometry
    preset: { focus: geometry, highlight: block }
    sentence: Turn the disk and pick out a block on one surface.
```

## Web

- Route `n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}`:
  - It replaces `read/$guideId/{-$file}/{-$lines}`.
  - `$at` is `b<hex>` (scroll to the block and flash it) or `L<a>-<b>` (as
    now).
  - Remove the pre-notebook `/read/...` redirect in step 7.
- `api/books.ts`: `useBook`, `useAsides`.
- `features/reader/`: `ReaderView` dispatches book or guide until step 7.
  - `BookContents`: the chapter's sections with pages, Continue, and chapter
    asides.
  - `BookSection`: the shell from `GuideSection` (actions, previous and next,
    "On this page", bottom bar, citation sheet, scroll and progress).
  - Progress key: `book:<id>:<chapter>`.
- Markdown for book sections:
  - `remarkBlockIds` hides each marker and puts `data-block` on the node
    after it.
  - Page markers become quiet printed page numbers in the margin.
  - Image links resolve to the book's assets.
  - `#anchor` links resolve through `book.yaml`.
- `features/reader/Aside.tsx`:
  - A collapsed row labelled "Corvus" with the title. `update` adds "newer
    than the book".
  - Expanded, it shows the body (book refs open the citation sheet, outside
    sources as links), then the explorer mount with its sentence.
  - Stale asides say the passage changed.
  - Section asides go under the section heading.
  - Open state is kept per session, collapsed by default.
- `features/explorers/ExplorerMount.tsx`: `GuideExplorer` renamed. It takes
  a name and a preset, keeps the error boundary and lazy loading, and shows
  an unknown name as one line.
- Rail (`SourceTree`): a book row has a chevron and expands to chapter rows.
  A chapter row opens its contents page and is highlighted while you read it.
- Browser tests: a section renders with its markers hidden, an aside opens
  under its block, the preset sets the explorer's starting state, an unknown
  explorer shows one line, and the rail expands.

## Explorer presets

- Catalog parameters for values passages give:
  - `block-size-tradeoff.blockSize` (`1024|2048|4096|8192`, default `4096`)
  - the rest as port step 5 needs them
- Each component takes its starting state from its parameters. `InodePointers`
  gets block size and pointer size.
- Logic tests for each new parameter.

## Port chapter 6 (written by us, at the learner's request)

- For each of the guide's 18 `::explorer` placements: find the book
  paragraph its guide section covers, write an aside with the placement's
  parameters as the preset, and add it with `corvus aside add`. Keep the
  YAML in the study repo, not in Corvus, as a record of what was added.
- Go through the 56 callouts. Keep only the ones that bring the book up to
  date (SSDs, ext4 features, `statx` since 2017) as `update` asides with
  their outside sources. Drop the rest.
- Checks and predictions are not ported. Quiz and Cards on a section
  generate from the book.

## `--replace`

- In each section, line up the old and new block lists by text hash (LCS).
  Unchanged blocks keep their id. A changed block between two unchanged ones
  keeps its id. Anything else gets a new id.
- Asides need no write: staleness is worked out on read from the stored
  hashes.
- Tests: edit one paragraph, insert one, delete one, move one to another
  section.

## Remove guides (step 7)

- Remove `ch06-guide` with `corvus source remove`, which deletes
  `data/guides/ch06-guide/`.
- Migration `0012-drop-guides.sql`: rebuild `sources` without `guide`, after
  deleting any guide rows and their chunks.
- Delete:
  - `sources/guides.ts`, `guides.ts`, `api/guides.ts`
  - `GuideContents`, `GuideSection`
  - `ui/guideBlocks.*`, `GuidePredict`, `guide-blocks.css`
  - the guide branch in `FileBody`/`FilePanel`
  - `scripts/import-learn-guide.mjs`
- Move `remarkLineAnchors` and `headingSlug` to `ui/markdown.logic.ts`.
- Drop the `guide` role from `registry.ts`, `search.ts`, `cli.ts`, `app.ts`,
  `agent/tools.ts`, `agent/prompt.ts` and `agent/digest.ts`. The digest
  describes a book (title, chapters, `book.yaml`).
- In `sysprog`, ignore `chapters/chapters/06-*.md` so search finds chapter 6
  once.

## Docs

- `docs/design.md`: a book source replaces the guide source, asides, refs
  with `#b<id>`, two writers.
- `docs/ui/reader.md`: the book reader, asides, the rail row that expands.
- `docs/ui.md`: the rail.
- On accepting ADR-0013: ADR-0008 "Superseded by ADR-0013", and ADR-0012
  "`::explorer` directive superseded by ADR-0013".
