# ADR-0016: Books from PDFs

**Status:** Accepted; superseded in part by
[ADR-0018](0018-books-from-pdfs-in-the-web-app.md) (web upload)

**Date:** 2026-12-01

## Context

ADR-0013 made the book a source kind and read chapter 6 from the study
repo's transcription folder. It said PDF ingest would come later and "will
produce the same folder". Corvus now has to handle a book nobody has written
corrections for. The research is in
[research/pdf-ingestion.md](../research/pdf-ingestion.md).

What it found:

- **Text is easy; structure is hard.** Every tool tested reads the PDF's text
  layer almost perfectly (words 0.98 to 1.00). What generic tools get wrong
  is structure:
  - The book's code font doesn't set the PDF monospace flag, so they lose
    almost every code block.
  - They get heading levels wrong, which breaks the `##` section split.
  - They turn columns into false tables.
  - They miss figures drawn as vectors.
- **Rules worked out from each PDF replace the hand corrections.** The study
  repo fixed these problems with 1,994 hand corrections in 22 per-chapter
  configs. The rules are a glyph-advance test for the code font, heading
  styles ranked by size and weight, the body text's left edge, and a
  hyphenation vocabulary from the same PDF. With them, 97.4% of code blocks
  come out exact and 98.2% of heading levels are right.
- **The rest can be found without an accepted copy.** About a hundred items
  in 964 pages remain. Glyph accounting, a second code extraction and caption
  matching find them.
- **An agent can fix most of that layout.** Claude Sonnet 5.5, given each
  page's image and extracted Markdown, improved 9 of 19 problem pages and
  made no clean page worse. A character-level wording check, with the PDF as
  arbiter, accepted 37 of 40 pages and rightly refused 3. The agent fixed
  tables, margin-split code, glued words and a vector figure. It missed the
  heading conventions and moved one heading to the wrong level.
- **Models that write text change it.** Local vision models changed
  identifiers the book printed (`usage_mssge`, `LC_TIME`).
- **Python is the only place the parts exist.** There is no layout model for
  Node. Two Python stacks work:
  - PyMuPDF + pymupdf-layout, which is AGPL-3.0.
  - pypdfium2 + Docling's Heron model, which are Apache-2.0 and BSD. With the
    same rules this stack gets 295 of 314 code blocks exact, against 307,
    for one known reason, and has better tables.

Corvus is open source under Apache-2.0, and each user runs it on their own
hardware. AGENTS.md asks for a reason before a new runtime.
Sources stay read-only, and only `uploads.ts` and `books.ts` write under the
data dir.

## Decision

- **`corvus book extract <file.pdf> [--pages a-b]` writes a transcription
  folder, and `corvus book add` adds it as today.** Extraction writes a
  staging folder under `<data dir>/ingest/<job>/`, in the layout `book add`
  already reads (`chapters/NN-<slug>.md`, `assets/chNN/`). It also writes:
  - `extract.json`: every block's page, bbox and rule, and every excluded
    span with its reason;
  - `flags.json`.

  The PDF itself is only read. `sources/books.ts` owns `ingest/` too, so the
  writers stay `uploads.ts` and `books.ts`.
- **The extractor is a separate Python program on permissively licensed
  parts.**
  - It lives in `tools/pdf-extract/`, with dependencies pinned by a uv
    lockfile, and Corvus runs it with `execFile` and argument arrays, as it
    runs git.
  - It uses pypdfium2 for glyphs, Heron (its ONNX export) for layout and the
    generic rules. If the done test can't be met that way, PyMuPDF (AGPL)
    is the fallback; Apache-2.0 is compatible with it.
  - Python is needed only for `book extract`; Corvus starts and serves
    without it. The reason for the new runtime is that the layout model
    doesn't exist for Node. The folder is the boundary, so a Node extractor
    can replace this one without changes to Corvus.
- **Rules are worked out per book, not written per book.** They cover:
  - the code font;
  - heading levels, with one style always at one level;
  - the body edge per page parity;
  - the hyphen vocabulary;
  - merging layout boxes that share a baseline;
  - figure crops led by captions;
  - page numbers (`/PageLabels`, or footer numbers fitted to PDF pages);
  - chapters from the PDF outline.

  The extractor writes no editorial text into the transcription. A short
  source note in the front matter is the exception.
- **Checks that need no accepted copy run after extraction and after any
  agent pass, and failures become flags.** The checks are:
  - glyph accounting per page against `extract.json`;
  - a second extraction of every code block, against the printed lines;
  - captions matched to figures;
  - heading-level consistency;
  - page-number order;
  - code-font spans that land outside code;
  - table row widths.

  Each flag carries its block, its page and the reason. The extractor
  renders an image of every flagged page into the staging folder.
- **An agent may change layout, never wording.**
  - **Optional, with a provider the user picks.** It is off until the user
    picks a provider that takes images; then it covers the flagged pages,
    or the whole book if the user chooses. It gets the page image and the
    extracted Markdown, and returns Markdown.
  - **What it may change:** headings, lists, tables, code fences, line
    breaks and indentation, where paragraphs join and split, spacing inside
    words, emphasis, inline code and block order. It may also box a figure
    for Corvus to crop from the PDF.
  - **The wording check decides each edit, with no accepted copy:**
    - Parse both versions as Markdown and ignore whitespace.
    - The non-space characters must be the same set. Inside each block they
      keep the extractor's order or the PDF's own order.
    - A hyphen between letters may come or go.
    - Characters that can be markup or text may change only toward the PDF
      page's count.
    - Characters may go only into a figure box that holds them in the PDF.
    - Anchors, page markers and image links stay.

    A page that fails the check or the checks keeps the extractor's version
    and its flags.
  - **It adds no words.** A description of a figure is Corvus's text, so it
    goes in an aside (ADR-0013).
  - **Recorded and replayed.** Accepted edits are recorded (provider, model,
    date, diff) and replayed on re-extraction without calling the agent
    again.
- **A book is added with its open flags, and the user fixes them in the web
  app.** Flags don't block `book add`; they go into the book with their page
  images.
  - The Reader marks each flagged block. Opening one shows the page image
    beside the text and the agent's edit, if there was one, as a diff.
  - The user can edit the block, ask the agent to redo it, or accept it as
    it is. Accepting closes the flag.
  - A fix is saved as an override (block, page, old and new text) and applied
    as `--replace` applies a chapter, so block ids and asides stay.
    Overrides are replayed on re-extraction.
  - A person's edit may change wording, since the person is the judge. The
    wording check still runs and shows what changed, but doesn't block it.
  - Nobody approves the agent's accepted edits one by one.
- **What users add is their responsibility.** Corvus doesn't vet uploads. It
  assumes the user may read the book and send its pages to the provider they
  chose, as chat already sends source passages to that provider.
- **No OCR, and no model-written words.** Scanned pages with no text layer
  are flagged and not extracted.
- **Provenance.** For a PDF book, `book.yaml` gets
  `origin: {kind: pdf, file, sha256}`. `original/` keeps the PDF as given
  beside the extracted chapter Markdown, and the reading copy still joins
  back to that Markdown byte for byte. The rest of ADR-0013 stands.

## Consequences

- Any born-digital book with a text layer can become a book source. The
  Reader, asides, refs and `--replace` don't change.
- Corvus is Apache-2.0, which fits the permissive stack. The PyMuPDF
  fallback would stay compatible but would make the extractor AGPL, which
  binds forks of it.
- Corvus gains a second runtime for one command: Python 3.12 and uv. With
  ONNX the install is small, and about 1.6 GB if tables keep TableFormer on
  torch. AGENTS.md says where Python is allowed. The extractor's tests run
  outside `pnpm check` until Python is present on every machine that runs
  the check.
- Harness providers need image input for the agent pass. A whole-book pass
  costs about $26 for this book with Sonnet 5.5; flagged pages only, about
  $3.
- The rules were tuned on one No Starch book. A book typeset another way will
  raise more flags until the rules learn it, so the milestone's done test
  includes a held-out PDF.
- Two-column layouts, code set as images, maths, right-to-left scripts and
  scanned books are not handled.
- The Reader gains flag markers and a fix view. A book with open flags is
  readable, and its unfixed blocks may be wrong in the ways the flags say.
- Web upload of a PDF is left for later; extraction starts from the CLI.
