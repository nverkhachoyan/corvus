# ADR-0013: Books replace guides; Corvus's additions are asides

**Status:** Accepted; the `##` split superseded in part by [ADR-0017](0017-chapters-without-sections.md), where a chapter with no sections is one section

**Date:** 2026-11-29

## Context

[ADR-0008](0008-guides-corvus-keeps.md) brought chapter 6 into Corvus as a
guide: a second, rewritten chapter that cites the book.
[ADR-0012](0012-explorers-in-the-reader.md) put its explorers in the Reader.
Reading works, but the learner reads an agent's rewrite instead of the book,
and every new chapter would need another rewrite.

The aim now is to read the book itself and hang Corvus's additions on it: an
explanation where a passage is hard, a newer source where the book is out of
date, an explorer under the paragraph it illustrates. The author's words and
Corvus's words stay in separate records. Agent text never goes into the
transcription.

The book is already transcribed. The study repo holds a validated Markdown
transcription of every chapter (`chapters/chapters/NN-*.md`, figures in
`chapters/assets/chNN/`, page markers as `<!-- source: … book-page: N -->`).
PDF ingest can wait until reading and asides have been proven on that.

## Decision

- **A source kind `book` replaces `guide`.** Its root is a folder Corvus owns,
  `<data dir>/books/<id>/`. Only `sources/books.ts` writes there. It replaces
  `sources/guides.ts`, so there are still two exceptions to "no code path
  writes inside a source root". A book is written whole: staged, then renamed
  into place. It has no watcher.
- **A book is added from a transcription folder** with
  `corvus book add <id> <folder> --chapter <NN> [--replace]`. For now the
  folder is the study repo's `chapters/` and only chapter 6 is added. PDF
  ingest comes later and will produce the same folder.
- **Layout:**
  - `book.yaml`: title, author, where it came from, and each chapter's
    sections (file, title, printed pages, the anchors each one holds) in
    reading order.
  - `original/`: byte-for-byte copies of the chapter files as added, with
    their sha256 recorded in `book.yaml`.
  - `chNN/`: the reading copy.
  - `assets/chNN/`: the figures, so the transcription's relative image links
    resolve unchanged.
- **The reading copy is the transcription split at its `##` headings, not
  rewritten.** The front matter (title, source note, contents) goes in
  `chNN/00-front.md`, which is not a reading section. Each section is
  `chNN/NN-<slug>.md`. Before every top-level block, ingest writes a marker
  line, `<!-- b:7f3a2c -->`. Remove the markers, join the files, and you get
  the original byte for byte. `book add` checks that before it writes.
- **Block ids are anchors, line numbers are not.** An id is created once, on
  the first add (`b` plus six hex digits of the block's hash, lengthened if
  two ids collide). Chapters and sections are named by the id of their
  heading. `--replace` lines up the old and new blocks in each section by
  text hash and reuses ids for blocks that are unchanged or changed in place.
  Refs to a block are `<book>:chNN/NN-<slug>.md#b7f3a2c`. Line numbers, where
  shown, are worked out from the current file when it is read.
- **Asides are rows in `corvus.db`**, never files in the book. An aside has:
  - the book and the block it hangs from
  - a scope: paragraph, section or chapter
  - a kind: `explain`, or `update` (newer than the book)
  - a title and a short Markdown body
  - its citations: book refs, each stored with the block's text hash, and
    outside sources by URL
  - optionally, an explorer mount
  - when it was written and by whom
- **An aside appears only after the learner confirms it.** For now, asides
  are written with `corvus aside add <book> <file.yaml>` at the learner's
  request. That is the confirmation. Later the study agent proposes them in
  chat and the learner keeps or dismisses them.
- **An aside can mount an explorer** from the catalog. The record holds the
  catalog name, a preset and one sentence. The preset is the passage's values
  as the explorer's starting parameters, checked against the catalog. The
  controls still move. The component's source is never in the aside or the
  book. An unknown name is one line of error, and the aside's text still
  shows. The catalog, the components and in-page rendering stay as in
  ADR-0012.
- **Stale:** after `--replace`, an aside is stale if any block it cites has a
  new text hash or no longer exists. It stays where its block is now, or at
  the top of the section if the block is gone, and says the passage changed.
  It never moves onto whatever paragraph took the old one's place.
- **The Reader reads books.** The route is
  `#/n/<nb>/read/<book>[/<chapter>[/<section>[/<anchor>]]]`. The anchor is a
  block id (`b7f3a2c`) or a line range (`L12-40`). The page is one section at
  a time, set as ADR-0008 set guides: contents page, previous and next, a
  sheet for citations, explorers in place. Under each block, its asides show
  collapsed and labelled Corvus. A section aside sits under the section's
  heading, and a chapter aside on the chapter's contents page.
- **The rail shows a book as a row that expands to its chapters.** A chapter
  opens its contents page.
- **A book's files have the role `reference`.** The `guide` role goes.
  Search, chunking and `Source.read` work on the reading copy as they do on
  any folder (ADR-0002). The markers are hidden from the Reader. Chunks keep
  them, so a hit can name its block.

## Consequences

- This supersedes ADR-0008 and ADR-0012's `::explorer` directive. The
  explorer catalog and its check now apply to aside mounts. ADR-0006 is
  unchanged.
- The chapter 6 guide is removed: its folder, its source row, the guide
  directive blocks (`check`, `predict`, `callout`, `key-ideas`,
  `interactive`, `explorer`) and `scripts/import-learn-guide.mjs`. Its prose,
  checks and predictions are not ported. Its 18 explorer placements become
  explorer asides on the book's paragraphs. Callouts that bring the book up
  to date become `update` asides, chosen one at a time.
- Refs to `ch06-guide:` in old chats stop resolving.
- The study repo's `sysprog` source also indexes chapter 6. Ignoring
  `chapters/chapters/06-*.md` there keeps search from finding the chapter
  twice.
- Asides aren't searchable yet, and a question asked about a paragraph isn't
  saved on it. Both come with the agent proposing asides.
- Section progress stays in the browser, keyed by book and chapter, until
  there is a learner record.
- A book from a PDF needs the PDF ingest that comes next. It writes the same
  layout, so the Reader and asides don't change.
