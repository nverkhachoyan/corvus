# ADR-0008: Guides Corvus keeps

**Status:** Superseded by [ADR-0013](0013-books-and-asides.md) (explorer cards earlier by [ADR-0012](0012-explorers-in-the-reader.md))

**Date:** 2026-11-29

## Context

Some books are hard to learn from as written. The author's study repo holds a
rewrite of the book's chapter 6 (`learn/`, an Astro site): twelve sections with
better explanations, outside sources, check questions, predictions and
interactive explorers, written by agents from the book's transcription and
citing it page by page. Reading it meant leaving Corvus for another app, and
Corvus searched it as `reference` text, the same as the book itself, so an
answer could cite an agent's rewrite as if it were the author.

The aim is for Corvus to write such guides itself later. Before building that,
the format and the reading experience should be proven with the existing
chapter.

## Decision

- **A guide is a source of a new kind, `guide`**, whose root is a folder Corvus
  owns: `<data dir>/guides/<id>/`. It holds flat Markdown sections
  (`01-disk-geometry.md`, …, numbered for reading order) that hold only their
  text, and a required `guide.yaml`: the title, summary, the book it rewrites,
  where it came from, and each section's title, description, book pages,
  goals, outside sources and status (draft or reviewed).
  Only `sources/guides.ts` writes there: it writes a guide whole, into a
  staging folder renamed into place, and deletes the folder when the source is
  removed. It has no watcher.
- **Every file in a guide has the new role `guide`**: a rewrite of
  reference text that cites it. The agent may cite guides and point the
  learner to them, says when it does, backs claims about the book with the book
  itself, and treats the book as right when the two disagree.
- **Guides are plain Markdown plus a few directive blocks** (`remark-directive`
  syntax): `check` with an `answer`, `predict` with `option`s, `callout` (kinds
  misconception, beyond, note, tip, warn), `key-ideas`, and `interactive` (a card
  linking to an explorer that runs elsewhere). No MDX: nothing in a guide runs
  code. Book citations are links whose target is a ref,
  `[p. 259](sysprog:chapters/chapters/06-….md#L1180-1227)`, shown as a chip
  with that label. The blocks render only for files in a guide source.
- **A guide is read in the Reader, a view of its own in the main pane**
  (`#/read/<guide>[/<section>[/L<start>-<end>]]`), not as files. The rail shows
  a guide as one row with its title and section count; the row opens its
  contents page (summary, sections with page ranges, Continue reading). A
  section page is set for reading in the type of the site it came from (system
  font, 17px, 72-character measure) with its goals, actions (Ask, Quiz,
  Cards), sources, previous and next, an "On this page" list on wide screens
  and a bottom bar on a phone. A citation of the book opens in a sheet over the
  page, like a footnote, with "Open in sidebar"; a ref to a guide section, from
  chat or anywhere, opens the Reader at the cited lines. The Library panel is
  hidden while reading. The browser remembers the last section, scroll
  position and sections opened.
- **A guide is added from a prepared folder** with `corvus guide add <id>
  <folder> [--replace]`. Nothing is written unless `guide.yaml` is valid and
  lists only files in the guide, every ref it cites resolves (the citation
  check quizzes use) and every link between its sections names one of its
  files. Generation, later, will produce the same folder.
- **Files on disk, not object storage or database rows.** The `Source`
  interface, search, file versions, the rail viewer and citations all work on
  folders already; MinIO or S3 would add a service, credentials and a network
  hop for one user on one machine, and backups cover `data/` as a whole.

This adds a second exception, beside uploads (ADR-0006), to "no code path
writes inside a source root". The learner's own sources stay read-only.

## Consequences

- Chapter 6 reads as a book in Corvus, cites the book by page, and is
  searchable and quizzable like any source; its explorers open on the
  published site. A first version opened guides in the rail as files; it
  proved the format and showed that reading needs the main pane.
- Answers to checks and predictions aren't saved yet; that belongs with a
  learner record shared by quizzes, decks and guides.
- A guide doesn't know when the book lines it cites change. Provenance and
  stale flags come with generation, which records them when it saves.
- The import from `learn/` is a one-off script (`scripts/import-learn-guide.mjs`),
  not a Corvus feature.
- Refs into the book name the study repo's path (`sysprog:chapters/…`); moving
  the book to its own source means importing the guide again.
