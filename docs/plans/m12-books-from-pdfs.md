# Milestone 12 working plan: books from PDFs

Delete this file when the milestone is done ([AGENTS.md](../../AGENTS.md)).
Decision: [ADR-0016](../adrs/0016-books-from-pdfs.md); research:
[research/pdf-ingestion.md](../research/pdf-ingestion.md). The prototype
(`~/Projects/corvus-pdf-research/`) is ported, not copied.

Every run writes to a scratch dir or a copy of the data dir, never `data/`.
The study repo is only read.

## 1. Done-test diff

- [x] `tools/pdf-extract/` project skeleton: Python 3.12, `pyproject.toml`,
      `uv.lock`, pytest
- [x] `donetest.py`: candidate (book folder or chapter Markdown) against
      `sysprog-book`'s `ch06`, markers, Contents and editorial lines
      stripped; scores each bar of the done test, lists every other
      difference and whether a flag covers it
- [x] Tests for the scorer's parts

Exit: `sysprog-book` against itself passes every bar; the research's
`heron-generic` output scores as the research says (104/112 code).

## 2. Extractor core

- [x] Glyphs from pypdfium2 as spans (font, size, flags, bbox, origin)
- [x] Heron ONNX layout: render, run, threshold, overlap clean-up, sort
- [x] Rules ported: code font, heading styles, body edge, hyphen
      vocabulary, mono headers to text, mostly-code tables to code
- [x] Markdown: prose with emphasis and inline code, code blocks, lists,
      headings with anchors, page markers, front matter with a source note
- [x] Writes `chapters/NN-<slug>.md`, `assets/chNN/`, `extract.json`

Exit: ch06 through the extractor scores near the research's Heron run on
the done-test diff.

## 3. Rules

- [x] Merge layout boxes that share a baseline
- [x] Page numbers: `/PageLabels`, else footer numbers fitted to pages
- [x] Chapters from the outline; `--pages` overrides
- [x] Caption-led figure crops (vector figures too)
- [x] Tables from glyph columns inside table boxes; inline code in cells
- [x] Code language tags; callout markers as one line after the block

Exit: on the done-test diff, sections, headings, tables, figures and words
meet their bars; code at least 108/112.

## 4. Checks and flags

- [x] Glyph accounting per page against `extract.json`'s exclusions
- [x] Second code extraction (words rebuilt by pitch) against each block
- [x] Captions and figures; heading consistency (one style, one level; no
      skipped level); page order; code-font spans outside code; table rows
- [x] `flags.json` (block text, page, line, reason) and a PNG of each
      flagged page

Exit: every inexact code block and every other difference in the diff is
flagged or explained. Met: ch06 passes every bar with 9 flags; the one
explained difference (p46, `print_statx` wrapped at its underscore) is in
`donetest.EXPLAINED`. The permissive stack meets the bars, so PyMuPDF isn't
needed.

## 5. Server and CLI

- [x] `sources/books.ts` owns `<data dir>/ingest/<job>/`
- [x] `corvus book extract <file.pdf> [--pages a-b] [--chapter NN] [--title t]`:
      execFile `uv run` (or `CORVUS_PDF_EXTRACT`), prints the job and flag
      count; the job keeps a copy of the PDF
- [x] `book add <id> --job <job>`: flags kept (DB rows on their blocks, page
      images in the book's `flags/chNN/`), `origin: {kind: pdf, file,
      sha256}`, the PDF in `original/`; a flag closed before stays closed
      while its block is unchanged; `book flags <id>` lists them
- [x] Migration: `book_flags`, `book_overrides`, `book_edits`
- [x] Tests

Exit: on a data-dir copy, extract and add `sysprog-pdf`; the done-test diff
passes on the book. Met (`~/corvus-spike/m12-data`), and `--replace` from
the same job keeps 538 of 538 block ids.

## 6. Web: fixing flags

- [x] API: list a chapter's flags, the page image, accept, save an override
- [x] Overrides applied as `--replace` applies a chapter (ids kept, asides
      re-pinned), replayed by `book add --replace`
- [x] Reader: flagged blocks marked; fix view with the page image beside the
      text; edit or accept (the agent's diff and asking the agent come with
      phase 7)
- [x] Logic tests and browser tests

Exit: on the copy server, a flagged block fixed in the Reader keeps its id
and aside through a re-extract and `--replace`. Met: `b556508` fixed through
the API on 4322, then `book add --replace` from the job kept 538 of 538 ids,
the aside and the fix.

## 7. Agent pass

- [x] Image input for harness providers (Claude Code first)
- [x] Provider setting for the pass: none (default), a provider, flagged
      pages or the whole book (`book extract --agent`, `--agent-pages`)
- [x] Wording check (`llm_eval.py` ported) with its own tests
- [x] Figure boxes cropped from the PDF
- [x] Accepted edits recorded and replayed on re-extract; refused edits
      listed (`book edits --refused`)
- [x] Ask the agent from the fix view, and the agent's edit of the page as a
      diff there

Exit: the done-test diff with the pass on scores no lower, and every refused
edit is listed. Met: Claude Code (Sonnet) on the 9 flagged pages edited 8,
refused none, $0.10; every bar still passes, words up to 0.9999 / 1.0000.
The first run lowered two scores, which led to two rules: a code line keeps
its inner spacing unless the page's code grid is flagged, and hyphen flags
stay open through an agent edit (the agent can't settle a line-end hyphen
either). A re-extract with `--book` asked one page and replayed 7 edits and
the person's fix with 545 of 545 ids kept; a fix made on the extractor's text
wins over the agent's edit of its page.

## 8. Held-out PDF, docs, done test

- [ ] A held-out PDF (from the author) through extract, add and fixing
- [x] `docs/design.md`, `docs/vision.md`, AGENTS.md, parking lot
- [ ] Done test checked; this plan deleted
