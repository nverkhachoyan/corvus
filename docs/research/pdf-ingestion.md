# PDF ingestion

Research for [milestone 12](../roadmap.md), written 2026-12-01
against `main` at `45b6f81`. The decision is
[ADR-0016](../adrs/0016-books-from-pdfs.md). The question it
answers comes from the parking lot: a PDF goes in, a book in the ADR-0013
layout comes out, and any book reads like chapter 6.

The study repo (`~/Projects/system-programming/chapters/`) was only read.
Every run, cache and model download went into a scratch directory outside
both repos and outside the data dir. The extraction tools ran locally, on
CPU. For the agent test, and with the author's approval, 40 pages of
chapters 6, 13 and 18 went to Claude (Sonnet 5.5, through Claude Code). No
other page left the machine.

## Short version

- **The text layer is good. Structure is what fails.** Every tool tested gets
  the words right: recall and precision of 0.98 to 1.00 on four chapters.
  They fail on code, heading levels, false tables and figures drawn as
  vectors. In the plain pymupdf4llm output for chapter 6, all 112 code blocks
  come out as prose paragraphs.
- **The cause is simple, and so is the fix.** The book's code font doesn't set
  the PDF monospace flag, so generic tools can't tell code from prose. A font
  whose glyphs all have the same advance width is the code font. On this book
  that test is exact.
- **Rules worked out from the PDF itself replace per-chapter corrections.** The
  study repo needed 1,994 hand corrections across 22 chapter configs. A
  scratch prototype that replaces them with rules inferred from each PDF
  (code font, heading styles, body margin, a hyphenation vocabulary) gets
  1,602 of 1,644 code blocks exact (97.4%) across all 22 chapters, against
  1,469 (89.4%) for the same engine with the configs removed. Plain
  pymupdf4llm gets none exact on the four chapters it ran on. The prototype
  gets 98.2% of heading levels right.
- **What the rules miss can be found without ground truth.** That covers 42
  code blocks, about 16 of 110 figures, 29 hyphen decisions and a few
  spanned-header tables. Checks that need no accepted copy (glyph accounting
  per page, a second extraction of each code block, caption-to-figure
  matching) find them. For this 964-page book that is about a hundred flagged
  items.
- **An agent can fix layout without touching the wording.** Claude Sonnet 5.5
  was given each page's image and its extracted Markdown. It improved 9 of
  19 problem pages and 5 of 21 clean ones. A mechanical wording check that
  uses the PDF as arbiter accepted 37 of the 40 pages, and all 3 refusals
  were deserved. It fixed tables, put back terminal output the extractor had
  pushed into the margin, rejoined glued and split words, and boxed a figure
  drawn as vectors. It fixed none of the heading conventions. The per-page
  scores missed three small regressions, which the chapter scores show: one
  heading at the wrong level, a box label made into a heading, and ten
  inline-code marks dropped. Cost: $0.027 and 9 s a page.
- **Being open source and run on users' machines narrows the licence
  question.** Corvus is now Apache-2.0. The AGPL PyMuPDF path is allowed,
  but every user and fork of the extractor would inherit its terms. A permissively
  licensed stack comes close:
  - Heron (Apache-2.0) with the same rules gets 295 of 314 code blocks exact
    on four chapters, against 307 for pymupdf-layout, and does better on
    tables.
  - pypdfium2 (Apache-2.0/BSD) gives the same font data as PyMuPDF.
- **Recommendation:** a Python extractor built on permissively licensed
  parts: pypdfium2 for glyphs, Heron for layout, and the generic rules.
  Corvus runs it with `execFile`, as it runs git. It writes the
  transcription folder `book add` already reads, plus a list of flags.
  1. An optional agent pass with the provider the user picks fixes layout,
     under the wording check.
  2. `book add` adds the book with what is still flagged. The Reader marks
     those blocks, and the user fixes them in the web app.

  PyMuPDF is the fallback.
- **Python needs a reason, and this is it.** There is no layout model for
  Node. Without one, nothing recognises region classes (header, caption,
  table, picture, footer). The Node-only tools tested (LiteParse, pdf.js,
  mupdf.js) are fast but get structure wrong. Heron has an official ONNX
  export, so a later port to Node (pdf.js plus Heron on onnxruntime-node) is
  possible. The folder boundary keeps that port from touching Corvus.
- **Models that write the text change it.** Two local vision models turned
  the book's `usage_mssge` into `usage_msg` and `usage_msge`, and one turned
  `LC_TIME` into `LOCALE`. That's why the agent edits the layout of the
  extracted text instead of transcribing the page, and why every edit goes
  through the wording check.

## What Corvus needs from an extractor

`corvus book add <id> <folder> --chapter NN` (`apps/server/src/books.ts:665`)
already turns a transcription folder into a book. It reads
`chapters/NN-*.md` and `assets/chNN/*` (`readTranscription`, `books.ts:506`),
and `buildBook` (`books.ts:557`) produces everything else. A PDF extractor
only has to write that folder. It must get these right:

| The extractor writes                                                                              | Corvus derives                                                                               |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| One UTF-8 Markdown file per chapter, `chapters/NN-<slug>.md`                                      | `original/` byte copy and its sha256                                                         |
| `# Chapter title` on the first line                                                               | Chapter title in `book.yaml`                                                                 |
| `##` section headings (a `## Contents` list is allowed and excluded); `###`–`######` below        | Section split into `chNN/NN-<slug>.md`, slugs (`slugify`, `books.ts:273`) and section titles |
| `<a id="…"></a>` lines: one per heading, one `book-page-N` per printed page                       | Each section's `anchors` list (`ANCHOR`, `books.ts:139`)                                     |
| A page comment per PDF page: `<!-- source: … book-page: N -->`                                    | Printed page ranges per chapter and section (`PAGE`, `books.ts:141`)                         |
| Fenced code with exact whitespace and a language tag; GFM tables; lists; emphasis and inline code | Block markers `<!-- b:xxxxxx -->` (`assignBlockIds`, `books.ts:253`)                         |
| Figure crops in `assets/chNN/` and `![caption](../assets/chNN/<file>)` links                      | The check that every image link resolves inside the book                                     |
| Correct reading order, with no running headers, footers or page numbers in the text               | Join-back check: markers out, files joined, equal to the original byte for byte              |

Two things in `book.yaml` don't fit a PDF yet. `origin` is
`{kind, folder}` (`books.ts:45`). And `original/` holds the Markdown that was
added, not the PDF. ADR-0016 proposes `origin: {kind: pdf, file, sha256}`
with the PDF kept in `original/` as well.

Chapter 6's accepted copy also has editorial lines the pipeline added: a
source-note blockquote, "_The `struct stat` definition, continued from
printed page 267._", "_Source margin label: …_" and "_Source margin callouts
in this block: ① → line 3_". ADR-0013 keeps Corvus's words out of the
transcription, so a generic extractor shouldn't write the first two kinds. A
generated source note in the front matter is fine. Margin callouts are book
content. They stay, written as one line after the block.

## What the study repo teaches

### How chapter 6 was made

`tools/chapters/06/convert_book_v2.py` drives pymupdf4llm 1.28.2's layout
regions (the pymupdf-layout ONNX model) and reads PyMuPDF span fonts for each
region. A per-chapter `chapter.json` then corrects it: region class and bbox
fixes, code indentation origins per page, margin cuts per page, words that
keep their hyphen, hand-written tables and prose, and text replacements, each
asserted to apply a set number of times. 22 chapter PDFs, 964 pages. Every
chapter has an integration review, a code check and a coverage check
(`metadata/validation/`).

### What plain extraction gets wrong

Plain pymupdf4llm 1.28.2 on chapter 6, diffed against the accepted copy:

- **Words: right.** Recall 0.999, precision 0.991, reading order 0.994, page
  attribution 0.999. Even `usage_mssge`, the book's own misspelling,
  survives.
- **Code: none.** All 112 code blocks are lost. A listing becomes paragraphs
  with its indentation collapsed:
  `{ struct statx statx_buffer; /* statx structure filled by statx() */ char usage_mssge[128]; …`.
  The code font (`TheSansMonoCondensed`) doesn't set the PDF monospace flag
  (`node/mono-probe.mjs`: `flagMono false`), and generic tools key on that
  flag.
- **Headings: 26% of levels right; 38 `##` sections instead of 13.** Run-in
  heads and margin labels turn into `##`.
- **Tables: 7 false.** Terminal output and listings in columns become pipe
  tables.
- **Figures: 9 of 9 present**, because chapter 6's figures are embedded
  images. In other chapters some figures are vector drawings, and every tool
  misses some of those.

pymupdf4llm 2.2 (2026-11-25) gives the same scores on chapters 6 and 13.
Turning the layout model off is worse: no tables, no heading levels, 5 of 9
figures.

### The hand corrections by kind

Counted from the 22 `chapter.json` configs (`scripts/tally_corrections.py`):

| Kind                                                        | Corrections | Generic rule                                                                                          | Still a person                            |
| ----------------------------------------------------------- | ----------: | ----------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Code indentation origin and margin cut, per page            |         442 | Body-text left edge per odd/even page, from body-font lines                                           | —                                         |
| Region forced to code, explicit code lists, code font names |         104 | Glyph-advance monospace test; a header set wholly in the code font is code                            | Residual code blocks (below)              |
| Layout-model class and bbox fixes                           |         219 | A table whose rows are mostly code is code; mono header → text                                        | Some: vector figures labelled text        |
| Code language tag                                           |         198 | Not in the prototype; a C/shell/text heuristic would do                                               | Wrong tags are harmless                   |
| Cross-page listing labels ("continued from printed page N") |         297 | Not written: editorial text, against ADR-0013                                                         | —                                         |
| Dehyphenation keep-list and fixes                           |         185 | Keep the hyphen when the hyphenated word appears mid-line in the same PDF and the joined form doesn't | 28 compounds joined, 1 kept, in 964 pages |
| Line-wrap joins (identifiers, URLs, margin labels)          |         117 | URL join; letter-spaced labels closed up                                                              | Some identifier wraps                     |
| Figure crops (bbox, caption, file name), missed regions     |         115 | Layout picture regions with their caption                                                             | 10 missed, 6 cropped short                |
| Inline code inside table cells                              |          89 | Mono spans in cells → backticks (not in the prototype)                                                | —                                         |
| Hand-written tables                                         |          36 | —                                                                                                     | Spanned headers (chapters 13, 18)         |
| Lists, paragraphs, prose, captions, definitions             |         113 | —                                                                                                     | Nested lists, definition lists            |
| Heading level, title or anchor                              |          36 | Section-header styles ranked by size, weight, slant; ties share a level                               | 1.8% of levels                            |
| Excluded regions (margins, annotations, false footers)      |          30 | Margin cut at the body edge                                                                           | Non-book annotations                      |
| Page mapping                                                |           3 | Footer numbers fitted to PDF pages                                                                    | Unnumbered openers and blanks inferred    |
| Inline styling, blockquote, other                           |          10 | —                                                                                                     | Yes                                       |
| **Total**                                                   |   **1,994** |                                                                                                       |                                           |

### Without corrections, and with generic rules

The same engine with every config removed, and the scratch prototype that
infers the rules from each PDF (`generic/make_generic.py`). Both ran on all
22 chapters, scored against the accepted Markdown:

| Over 22 chapters                         | Engine, no corrections |         Generic rules |
| ---------------------------------------- | ---------------------: | --------------------: |
| Code blocks exact                        |  1,469 / 1,644 (89.4%) | 1,602 / 1,644 (97.4%) |
| Code lines exact                         |                 ~86.6% |                ~99.0% |
| Heading levels right                     |                  95.4% |                 98.2% |
| Chapters with the right `##` sections    |                21 / 22 |               21 / 22 |
| Table cell F1 (30 tables) / false tables |              0.911 / 7 |             0.911 / 3 |
| Figures on the right page                |              100 / 110 |             100 / 110 |
| Word recall                              |                 0.9942 |                0.9945 |
| Inline code recall                       |                  0.944 |                 0.944 |

The rules are about 70 lines in all. Each one comes from a measurement of the
PDF, not of this book:

- **Code font.** A font with at least 50 glyph pairs where more than 90% of
  advances (divided by size) are one width. On chapter 6 it picks out exactly
  the three TheSansMono faces.
- **Heading levels.** Styles of section-header regions ranked by size, then
  weight, then upright over italic, from `##` down.
- **Body edge.** The most common left x of body-font lines on odd and on even
  pages. It sets the code indentation origin and the margin cut.
- **Hyphens.** The vocabulary of hyphenated and whole words in the same PDF.

### What still needs a person

Generic output, all 22 chapters (`scripts/residuals.py`):

- **42 code blocks not exact.** Mostly terminal output with columns aligned by
  spaces (`utmpdump`, `ps`, `stat`, `readelf`), one-line commands set beside a
  margin label, and listings cut at a page break mid-comment. The text is
  right. The whitespace or the block boundaries aren't.
- **About 16 figures.** 10 are missed and 6 cropped short. All are vector
  drawings the layout model labelled as text or table.
- **29 hyphen decisions.** For example `low-level`, `whitespace-separated`
  and `floating-point` joined, and `double-precision` kept where the accepted
  copy joins it.
- **Spanned-header tables.** Chapter 13 scores a table cell F1 of 0.52 and
  chapter 18 has one such table. A person wrote them by hand last time.
- **Nested list indentation, definition lists, a few inline styles.**
- **Text that isn't in the text layer.** Chapter 18's recall is 0.982 for
  every tool. The accepted copy transcribes text from raster figures by hand.

### The checks that proved the output right

From `metadata/validation/README.md` and the chapter 6 scripts:

1. **Page word accounting** (`check_coverage.py`). The multiset of words in
   each page's source regions equals the words in that page's Markdown, after
   listed exclusions. This catches dropped, doubled and misplaced text.
2. **A second, independent code extraction** (`validate.py`). Poppler's
   `pdftotext -layout` on each block's crop, plus Poppler word positions
   rebuilt into lines by character pitch. The two must agree with the block on
   non-whitespace text, string literals and shell quotes. This catches
   indentation and spacing errors.
3. **Rendered-AST check.** Pandoc parses the Markdown back and finds exactly
   the extracted code blocks, so no fence or table broke.
4. **Region overlap audit.** Nested region rectangles flag reading-order
   risks. It needed visual review to catch the chapter 18 defect: "a zero
   candidate count … does not prove complete reading order".
5. **Visual review** of repaired and uncertain regions, every page in some
   chapters. **Rebuild reproducibility:** the same Markdown and image bytes
   from the caches.

The checks were per-chapter too: `validate.py` and `check_coverage.py`
hard-code page lists and margin tokens for chapter 6. A generic version
derives its exclusions from the extractor's own record of what it left out
and why. Checks 1 to 3 need no accepted copy, so they can run on any book.
Visual review becomes the flag list.

## Tools as of 2026-12-01

Versions and dates are from PyPI and npm on 2026-12-01. Licences are from
package metadata, checked against the projects' own pages.

| Tool                                                                                                                                                             | Version (released)                           | What it is                                                                                                                              | Licence                                                                                                                                                                                                                                                                                                          | From a Node server                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [PyMuPDF](https://pypi.org/project/PyMuPDF/) + [pymupdf4llm](https://pypi.org/project/pymupdf4llm/) + [pymupdf-layout](https://pypi.org/project/pymupdf-layout/) | 2.2 (2026-11-25); 1.28.2 (2026-08-06) tested | MuPDF text layer with per-glyph fonts and boxes; a small ONNX layout model; Markdown                                                    | AGPL-3.0 or Artifex commercial. pymupdf-layout was PolyForm Noncommercial through 1.28.0 and AGPL from 1.28.2. The 2.2 wheels carry no licence metadata.                                                                                                                                                         | Python child process; ~260 MB venv, CPU only                          |
| [Docling](https://pypi.org/project/docling/)                                                                                                                     | 2.155.0 (2026-11-30)                         | IBM's converter: [Heron](https://arxiv.org/abs/2509.11720) layout model, TableFormer, optional OCR and VLMs                             | MIT; [Heron weights](https://huggingface.co/docling-project/docling-layout-heron) Apache-2.0, also as an [official ONNX export](https://huggingface.co/docling-project/docling-layout-heron-onnx); [TableFormer weights](https://huggingface.co/docling-project/docling-models) CDLA-Permissive-2.0 / Apache-2.0 | Python child process or `docling-serve` over HTTP; ~1.6 GB with torch |
| [pypdfium2](https://pypi.org/project/pypdfium2/)                                                                                                                 | 5.15.2 (2026-11-09)                          | Python binding to PDFium (Chrome's PDF engine): per-glyph font name, size, flags and positions                                          | Apache-2.0 / BSD-3-Clause                                                                                                                                                                                                                                                                                        | Python child process; ships with Docling                              |
| [Marker](https://pypi.org/project/marker-pdf/)                                                                                                                   | 2.2.1 (2026-11-27)                           | Datalab's converter; [Marker 2](https://github.com/datalab-to/marker/releases) is a rewrite with `fast` (CPU), `balanced` and VLM modes | Code Apache-2.0; weights modified OpenRAIL-M (free for research, personal use and small companies)                                                                                                                                                                                                               | Python child process; `balanced` wants a GPU                          |
| [MinerU](https://pypi.org/project/mineru/)                                                                                                                       | 4.3.0 (2026-12-01)                           | OpenDataLab's parser; 4.x has tiers `basic` (CPU pipeline) to VLM                                                                       | MinerU Open Source License (Apache-2.0 plus terms; AGPL-3.0 until 2026)                                                                                                                                                                                                                                          | Python child process or its API server; ~1.5 GB with models           |
| [LiteParse](https://www.npmjs.com/package/@llamaindex/liteparse)                                                                                                 | 2.21.5 (2026-12-01)                          | LlamaIndex's local parser; Rust core on PDFium, Node binding, Markdown since 2.1                                                        | Apache-2.0                                                                                                                                                                                                                                                                                                       | In process (npm, native); 66 MB                                       |
| [mupdf.js](https://www.npmjs.com/package/mupdf)                                                                                                                  | 1.28.6 (2026-11-09)                          | MuPDF as WASM: structured text with fonts and glyph boxes                                                                               | AGPL-3.0-or-later                                                                                                                                                                                                                                                                                                | In process (npm); 14 MB                                               |
| [pdf.js](https://www.npmjs.com/package/pdfjs-dist)                                                                                                               | 6.5.438 (2026-11-01)                         | Mozilla's renderer: text items with positions and a guessed font family                                                                 | Apache-2.0                                                                                                                                                                                                                                                                                                       | In process (npm); 38 MB                                               |

Vision models that convert whole pages (granite-docling 258M, MinerU2.5,
PaddleOCR-VL 1.6, dots.ocr, olmOCR 2) lead the published benchmarks. The
[PaddleOCR-VL-1.6 paper](https://arxiv.org/pdf/2606.03264) puts itself at
96.3 on OmniDocBench v1.6, ahead of MinerU2.5-Pro (95.8). Those benchmarks
score text similarity. They don't score exact code whitespace or unchanged
identifiers, and those are what matter here. They need a GPU to run at a
usable speed.

Benchmarks published by vendors disagree with each other.
[Datalab's Marker 2 post](https://www.marktechpost.com/2026/07/24/datalab-marker-v2-vs-mineru-docling-and-liteparse-benchmark-breakdown/)
puts Marker first. [LlamaIndex's](https://www.llamaindex.ai/blog/liteparse-updates-september-2026)
puts LiteParse ahead of pymupdf4llm. None of them use a book with code
listings. The local runs below are the evidence for this decision.

## Scored comparison

Four chapters: 06 (the hard one, and the done test), 01 (easy), 18 (terminal
tables and raster figures) and 13 (spanned-header tables). All runs were on
CPU on one machine (Ryzen AI 9 HX PRO 370, 24 threads, 54 GB). Every tool ran
with OCR off, since the PDFs are born digital. Marker `balanced` and MinerU's
VLM tiers need a GPU or a VLM server, so they weren't run. "Pipeline engine"
is the study repo's engine with its corrections removed. "Generic" is the
scratch prototype.

| Ch  | Tool                | Words recall / precision | Order | Inline code | Code blocks exact | Code lines exact | Tables F1, false | Figures | Headings found / level / `##` sections | Pages | s/page |
| --- | ------------------- | ------------------------ | ----- | ----------- | ----------------- | ---------------- | ---------------- | ------- | -------------------------------------- | ----- | ------ |
| 06  | pymupdf4llm 1.28.2  | 0.999 / 0.991            | 0.994 | 0.00        | 0/112             | 0%               | 0.97, 7          | 9/9     | 100% / 26% / 38 of 13                  | 0.999 | 0.14   |
| 06  | Docling 2.155       | 0.999 / 0.998            | 0.997 | 0.00        | 14/112            | 2%               | 0.99, 2          | 9/9     | 100% / 0%\* / 2 of 13                  | 0.973 | 0.55   |
| 06  | Marker 2.2.1 `fast` | 0.990 / 0.987            | 0.984 | 0.00        | 0/112             | 0%               | 0.98, 33         | 0/9     | 100% / 26% / 89 of 13                  | 0.989 | 0.20   |
| 06  | LiteParse 2.21.5    | 0.997 / 0.983            | 0.981 | 0.02        | 18/112            | 21%              | 0.92, 39         | 0/9     | 98% / 76% / 0 of 13                    | none  | 0.01   |
| 06  | MinerU 4.3 `basic`  | 0.994 / 0.989            | 0.987 | 0.00        | 17/112            | 26%              | 0.91, 3          | 8/9     | 100% / 26% / 56 of 13                  | 0.993 | 0.75   |
| 06  | Pipeline engine     | 0.999 / 0.998            | 0.998 | 0.85        | 103/112           | 92%              | 0.97, 1          | 9/9     | 100% / 100% / 13 of 13                 | 0.999 | 0.18   |
| 06  | **Generic**         | 1.000 / 0.997            | 0.993 | 0.85        | **108/112**       | **96%**          | 0.97, 0          | 9/9     | 100% / 100% / 13 of 13                 | 1.000 | 0.19   |
| 01  | pymupdf4llm 1.28.2  | 0.998 / 0.993            | 0.995 | 0.00        | 0/53              | 0%               | 1.00, 3          | 7/7     | 100% / 85% / 1 of 7                    | 0.998 | 0.16   |
| 01  | Docling 2.155       | 0.999 / 0.997            | 0.996 | 0.00        | 6/53              | 3%               | 1.00, 7          | 6/7     | 100% / 0%\* / 2 of 7                   | 0.978 | 0.60   |
| 01  | Marker 2.2.1 `fast` | 0.990 / 0.993            | 0.988 | 0.00        | 0/53              | 0%               | 1.00, 13         | 0/7     | 98% / 15% / 95 of 7                    | 0.989 | 0.21   |
| 01  | LiteParse 2.21.5    | 0.999 / 0.988            | 0.990 | 0.09        | 26/53             | 46%              | 0.61, 9          | 0/7     | 100% / 85% / 0 of 7                    | none  | 0.01   |
| 01  | MinerU 4.3 `basic`  | 0.994 / 0.993            | 0.990 | 0.00        | 17/53             | 44%              | 1.00, 5          | 6/7     | 100% / 15% / 54 of 7                   | 0.994 | 0.72   |
| 01  | Pipeline engine     | 1.000 / 0.996            | 0.998 | 1.00        | 49/53             | 98%              | 1.00, 0          | 7/7     | 100% / 100% / 7 of 7                   | 1.000 | 0.17   |
| 01  | **Generic**         | 1.000 / 0.996            | 0.998 | 1.00        | **51/53**         | **99%**          | 1.00, 0          | 7/7     | 100% / 100% / 7 of 7                   | 1.000 | —      |
| 18  | pymupdf4llm 1.28.2  | 0.981 / 0.981            | 0.980 | 0.00        | 0/90              | 0%               | 0.91, 2          | 2/3     | 93% / 71% / 1 of 8                     | 0.980 | 0.17   |
| 18  | Docling 2.155       | 0.983 / 0.993            | 0.986 | 0.00        | 15/90             | 4%               | 0.97, 0          | 2/3     | 93% / 0%\* / 2 of 8                    | 0.959 | 0.65   |
| 18  | Marker 2.2.1 `fast` | 0.978 / 0.987            | 0.976 | 0.00        | 0/90              | 0%               | 0.97, 9          | 0/3     | 93% / 29% / 46 of 8                    | 0.976 | 0.23   |
| 18  | LiteParse 2.21.5    | 0.983 / 0.983            | 0.977 | 0.06        | 32/90             | 31%              | 0.64, 23         | 0/3     | 93% / 71% / 0 of 8                     | none  | 0.01   |
| 18  | MinerU 4.3 `basic`  | 0.976 / 0.991            | 0.978 | 0.00        | 29/90             | 30%              | 0.81, 1          | 2/3     | 93% / 29% / 33 of 8                    | 0.976 | 0.71   |
| 18  | Pipeline engine     | 0.982 / 0.992            | 0.986 | 0.72        | 74/90             | 72%              | 0.91, 0          | 2/3     | 93% / 100% / 8 of 8                    | 0.982 | 0.22   |
| 18  | **Generic**         | 0.982 / 0.991            | 0.985 | 0.72        | **89/90**         | **100%**         | 0.91, 0          | 2/3     | 93% / 100% / 8 of 8                    | 0.982 | 0.22   |
| 13  | pymupdf4llm 1.28.2  | 0.989 / 0.980            | 0.981 | 0.00        | 0/59              | 0%               | 0.52, 2          | 8/8     | 100% / 59% / 1 of 7                    | 0.986 | 0.14   |
| 13  | Docling 2.155       | 0.998 / 0.994            | 0.995 | 0.00        | 3/59              | 2%               | 0.79, 3          | 8/8     | 100% / 0%\* / 2 of 7                   | 0.976 | 0.82   |
| 13  | Marker 2.2.1 `fast` | 0.986 / 0.984            | 0.977 | 0.00        | 0/59              | 0%               | 0.74, 10         | 0/8     | 96% / 33% / 35 of 7                    | 0.983 | 0.24   |
| 13  | LiteParse 2.21.5    | 0.992 / 0.975            | 0.979 | 0.01        | 23/59             | 29%              | 0.56, 20         | 0/8     | 100% / 55% / 1 of 7                    | none  | 0.01   |
| 13  | MinerU 4.3 `basic`  | 0.981 / 0.989            | 0.976 | 0.00        | 24/59             | 32%              | 0.72, 2          | 8/8     | 96% / 33% / 27 of 7                    | 0.980 | 0.82   |
| 13  | Pipeline engine     | 0.988 / 0.991            | 0.988 | 0.84        | 55/59             | 84%              | 0.52, 0          | 8/8     | 100% / 91% / 7 of 7                    | 0.988 | 0.23   |
| 13  | **Generic**         | 0.988 / 0.992            | 0.989 | 0.84        | **59/59**         | **100%**         | 0.52, 0          | 8/8     | 100% / 91% / 7 of 7                    | 0.988 | —      |

\* Docling's heading hierarchy is right relative to itself, but every
heading is one level off from the book's, so none counts as exact.

What the table says:

- **Text fidelity is a solved problem; nothing separates the tools on it.**
  Docling has the best precision and order. Every tool is above 0.97.
- **Code separates them.** No generic tool reproduces half the code blocks
  exactly, and none marks more than 9% of inline code. They keep some line
  breaks but lose indentation or block boundaries. Only engines that read
  span fonts get code right.
- **Headings and sections.** Generic tools give 0 to 95 `##` sections where
  the book has 7 to 13. Corvus splits sections at `##`, so this has to be
  right.
- **Tables.** Marker and LiteParse turn code and terminal output into many
  false tables. Spanned headers defeat every tool. TableFormer (Docling) does
  best on chapter 13 (0.79).
- **Figures.** Marker `fast` and LiteParse export no images. MinerU and
  Docling miss one in some chapters.
- **Speed is not the constraint.** The slowest CPU run is under a second a
  page, about 13 minutes for this whole book.

## A permissively licensed stack

The generic rules need two things from the PDF stack: glyphs with their
fonts and positions, and layout regions. Both have permissively licensed
sources.

**Heron instead of pymupdf-layout.** Docling 2.155 ran its Heron layout
model and TableFormer on the four chapters (`scripts/heron_dump.py`). Its
regions were turned into the layout the prototype reads
(`heron_to_layout.py`). They are sorted top to bottom, because Docling's
cluster ids follow detection order, not reading order. The same rules then
ran with PyMuPDF glyphs, so only the layout model differs:

| Ch  | Layout         | Words recall / precision | Order | Code blocks exact | Code lines exact | Tables F1, false | Figures | Heading levels / `##` sections |
| --- | -------------- | ------------------------ | ----- | ----------------- | ---------------- | ---------------- | ------- | ------------------------------ |
| 06  | pymupdf-layout | 1.000 / 0.997            | 0.993 | 108/112           | 96%              | 0.97, 0          | 9/9     | 100% / 13 of 13                |
| 06  | Heron          | 1.000 / 0.995            | 0.992 | 104/112           | 96%              | 0.99, 0          | 9/9     | 100% / 13 of 13                |
| 01  | pymupdf-layout | 1.000 / 0.996            | 0.998 | 51/53             | 99%              | 1.00, 0          | 7/7     | 100% / 7 of 7                  |
| 01  | Heron          | 0.999 / 0.995            | 0.997 | 50/53             | 99%              | 1.00, 1          | 6/7     | 100% / 7 of 7                  |
| 18  | pymupdf-layout | 0.982 / 0.991            | 0.985 | 89/90             | 100%             | 0.91, 0          | 2/3     | 100% / 8 of 8                  |
| 18  | Heron          | 0.984 / 0.988            | 0.984 | 85/90             | 99%              | 0.97, 0          | 2/3     | 100% / 8 of 8                  |
| 13  | pymupdf-layout | 0.988 / 0.992            | 0.989 | 59/59             | 100%             | 0.52, 0          | 8/8     | 91% / 7 of 7                   |
| 13  | Heron          | 0.999 / 0.989            | 0.993 | 56/59             | 99%              | 0.79, 1          | 8/8     | 91% / 7 of 7                   |

- **Code:** Heron gets 295 of 314 blocks exact, against 307.
- **The extra misses have one cause.** Heron sometimes splits one printed
  code line into two boxes, so the right half lands at the end of the block
  (`getpwuid(uid)) == NULL )` after the closing brace). Merging boxes that
  share a baseline before glyphs are assigned should fix that. It hasn't
  been tried.
- **Tables:** better (chapter 13: 0.79 against 0.52), but with one false
  table each in chapters 1 and 13.
- **Figures:** one fewer in chapter 1.
- **Speed and size:** 0.6 s/page for Heron and TableFormer on torch (CPU),
  against about 0.14 for pymupdf-layout, and Docling with torch is about
  1.6 GB. Heron's official ONNX export runs on onnxruntime without torch,
  and in Node on onnxruntime-node. TableFormer needs torch. So tables would
  either keep torch or come from the glyph rules inside Heron's table boxes.
  None of these options is measured yet.

**pypdfium2 instead of PyMuPDF for glyphs.** pypdfium2 5.15.2 read chapter
6's 115,911 characters at 10 ms/page with full font names
(`scripts/pdfium_mono_probe.py`). The glyph-advance test flags exactly the
three TheSansMono faces, as it does with PyMuPDF. Porting the rules from
PyMuPDF's span dicts to PDFium's per-character calls is mechanical, but it
isn't done.

## Agents and vision models

### Models that write the text

Two local probes ran on chapter 6, CPU only:

- Docling's code-enrichment model (~21 s/page). It turned `usage_mssge` into
  `usage_msg` and `setlocale(LC_TIME, …)` into `setlocale(LOCALE, …)`.
- granite-docling 258M as a whole-page VLM (~43 s/page). It turned
  `usage_mssge` into `usage_msge`, indented with tabs and moved code into
  prose.

Both "corrected" text the book printed. In a book about system programming,
a changed identifier is worse than a missing line, because a reader can't
see that it changed. So a model must not be the source of the text. It can
still be the source of the layout.

### An agent that fixes layout (tested)

**Setup.** 40 pages, chosen as follows:

- **19 problem pages:** every page of chapters 6, 13 and 18 where the
  generic output's layout differs from the accepted copy. They were chosen
  with the accepted copy, so this measures repair, not detection.
- **21 clean pages** as controls.

Each page went to Claude Sonnet 5.5 through `claude -p` (Claude Code
2.1.334, with no tools, no MCP servers and no saved session). This is how
Corvus drives a harness provider. The model got the page image at 150 dpi,
the chapter's heading outline and the page's extracted Markdown. The prompt
(`llm/system-prompt.md`) asks for layout fixes only, plus one other kind: a
figure that came out as loose text becomes `FIGURE: x0 y0 x1 y1`, which
Corvus crops from the PDF.

|                                       | Problem pages (19) | Clean pages (21) |
| ------------------------------------- | -----------------: | ---------------: |
| Accepted by the wording check         |                 16 |               21 |
| Improved, nothing worse (page scores) |                  9 |                5 |
| Changed, no effect on the scores      |                  5 |                3 |
| Returned unchanged                    |                  2 |               13 |
| Refused by the wording check          |                  3 |                0 |

Chapter scores with the accepted pages put back:

| Ch  | Code lines exact | Inline code | Tables F1     | Figures   | Heading levels | Word precision |
| --- | ---------------- | ----------- | ------------- | --------- | -------------- | -------------- |
| 06  | 95.9% → 99.1%    | 0.85 → 0.95 | 0.966 → 0.990 | 9/9       | 100%           | 0.997 → 0.998  |
| 13  | 100%             | 0.84 → 0.82 | 0.52 → 0.74   | 8/8       | 91%            | 0.992 → 0.994  |
| 18  | 99.8% → 99.7%    | 0.72 → 0.95 | 0.91 → 0.92   | 2/3 → 3/3 | 100% → 96%     | 0.991 → 0.995  |

- **Fixed:**
  - Tables: three pages reach cell F1 1.0, and chapter 13's spanned-header
    table rises from 0.38 to 0.56.
  - Terminal output the extractor had pushed into the margin, put back on
    its lines.
  - Words the extraction glued together or split ("Formattinginformation",
    "func tions").
  - Emphasis that came out as literal underscores: `Set_delay-const_in`
    became "Set _delay-const_ in", as printed.
  - Inline code marks.
  - Chapter 18 page 31's figure drawn as vectors, boxed. Its 199 characters
    of loose text went, all of them inside the box according to the PDF.
  - The extractor's own editorial wrappers, removed.
- **Not fixed:** the box-title and "Note" heading conventions (0 of 4).
  Chapter 6's 4 inexact code blocks are still inexact, though their lines
  improved.
- **Wrong, on accepted pages:**
  - One heading moved from level 4 to 3 (chapter 18 page 10).
  - A "WARNING" box label became a heading (chapter 13 page 7).
  - Ten inline-code marks went from a table (chapter 13 page 8).

  The first breaks a rule a check can test: headings set in the same style
  share a level.
- **Refused:**
  - Callout markers changed from ① to ❶, and that page's code also got
    worse.
  - The book's "Note" label dropped.
  - Markup that left literal backticks on screen.
- **Cost and time:** $1.09 for the 40 pages ($0.027 a page), 9.1 s a page,
  five at a time. That's about $3 for this book's hundred flagged pages and
  about $26 for all 964.

### The wording check

The first version compared words and punctuation. It refused 15 of the 40
pages, mostly wrongly:

- It counted the extractor's own wrappers as book text.
- It took spacing fixes for new words.
- It read failed Markdown emphasis as punctuation.

What works is to compare characters, with the PDF as arbiter
(`scripts/llm_eval.py`):

- Parse both versions as Markdown and compare the rendered text, so markup
  isn't text. Ignore whitespace, so spaces may be added or removed.
- The non-space characters must be the same set. Inside each block, they
  keep either the extractor's order or the PDF's own order. For prose that
  means the PDF's text runs. For code, every line must be made of glyphs
  from one printed line, read left to right.
- A hyphen between letters may be added or dropped (line-end hyphenation).
- Characters that can be markup or text (`*`, `_`, `` ` ``, `|`, `\`) may
  change only toward the count on the PDF page.
- Control characters and table rules aren't text. The extractor's editorial
  wrappers may go.
- Characters may go only into a FIGURE box, and only if the PDF has them
  inside that box.
- Anchor lines, page markers and image links stay exactly as they were.

With these rules, 37 of 40 pages passed, and all 3 refusals were right. None
of it needs an accepted copy.

### Rules for an agent pass

1. **Layout, never wording.** An agent may change anything the wording check
   allows: headings, lists, tables (in HTML when cells span), code fences,
   line breaks and indentation, where paragraphs join and split, spacing
   inside glued or split words, emphasis and inline code, block order (into
   the PDF's order), removing the extractor's wrappers, and boxing a figure
   for Corvus to crop.
2. **No added words.** A description of a figure would be Corvus's text, so
   it goes in an aside (ADR-0013).
3. **Checks again afterwards.** The checks run again after the pass, plus one
   more: headings of one style share a level. A page that fails keeps the
   extractor's version and its flag.
4. **The user picks the provider, or none.** Any configured provider that
   takes images will do. Corvus's harness providers
   (`apps/server/src/providers/`) need image input added. Corvus doesn't
   vet what users add: each user is responsible for having the right to read
   the book and to send its pages to the provider they chose. Chat already
   sends source passages to that provider.
5. **Scope:** the flagged pages by default, the whole book as an option. On
   the clean pages tested, the agent made nothing worse.
6. **Recorded and replayed.** Every accepted edit is recorded (provider,
   model, date, page, diff) and replayed when the book is extracted again.
   Re-extracting doesn't call the agent again, and asides keep their blocks.
7. **Review.** Nobody approves the agent's edits one by one. What neither
   the rules nor the agent resolved stays flagged, and the Reader shows the
   agent's diff beside the page image when the user opens a flag.

## Node-native options

The Node-native libraries were probed on chapter 6 (`node/*.mjs`):

- **mupdf.js 1.28.6.** Per-glyph fonts, sizes and origins at 3 ms/page. The
  glyph-advance test finds the three TheSansMono faces exactly, as PyMuPDF
  does. It is MuPDF's text layer in WASM, so it is as good as PyMuPDF for
  characters, and it is also AGPL. It has no layout model.
- **pdf.js 6.5.** Text items with positions at 6 ms/page. Its guessed family
  put the code font's 36,472 characters under `monospace`, which is enough
  for the code test. Real font names didn't resolve. Apache-2.0. No layout
  model.
- **LiteParse 2.21.5.** By far the fastest end to end (0.01 s/page), but its
  Markdown has no page boundaries and no `##` sections, and its tables are
  the weakest in the comparison.

A Node-only extractor would mean pdf.js for glyphs, Heron's official ONNX
export (Apache-2.0) on `onnxruntime-node`, and the generic rules ported to
TypeScript. Heron with the rules is measured above, in Python. In Node, its
pre- and post-processing and the rules would all need porting. The Node
port is a reason to keep the extractor behind a folder boundary, not a
reason to wait.

## Licence

Corvus is public on GitHub, and each user runs it on their own machine. Two
facts shape the licence question:

- **The repo had no LICENSE file**, so nobody else could legally use or
  change the code. It is now Apache-2.0: permissive, with a patent grant,
  and compatible with every dependency here, including the AGPL fallback.
- **AGPL-3.0 governs distribution, not use.** It also covers network use of
  modified versions. A user who runs Corvus and PyMuPDF on their own machine
  owes nothing, whatever they use it for.

| Stack                                                                                                                 | What Corvus and its users take on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PyMuPDF + pymupdf4llm + pymupdf-layout (AGPL-3.0)                                                                     | Corvus's licence must be compatible with AGPL-3.0 (MIT, Apache-2.0, BSD, GPL-3.0 and AGPL all are). The extractor imports PyMuPDF, and the FSF treats that as one combined work. The Node server only runs the extractor with `execFile`. Programs that talk through command-line arguments and files are separate programs, so the server isn't bound. Corvus ships source with a lockfile, and uv fetches PyMuPDF on the user's machine. A Docker image or installer that bundles PyMuPDF must carry the AGPL notice and offer the source. A fork that closes the extractor's code isn't allowed. pymupdf-layout was noncommercial-only through 1.28.0 and AGPL from 1.28.2. The 2.2 wheels carry no licence metadata, so pin 1.28.2. |
| pypdfium2 + Heron + TableFormer (Apache-2.0, BSD-3-Clause, MIT; TableFormer weights CDLA-Permissive-2.0 / Apache-2.0) | Nothing beyond keeping the notices. Any Corvus licence works, and so does any fork.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Marker weights, MinerU                                                                                                | Revenue caps, usage thresholds or attribution terms that bind every user. Ruled out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

This isn't legal advice. The AGPL reading follows the FSF's
[GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#MereAggregation) and the
[AGPL text](https://www.gnu.org/licenses/agpl-3.0.html).

**Recommendation: the permissive stack.** Today it costs 12 exact code
blocks on four chapters, from one known cause, and it does better on tables.
It keeps the extractor under Corvus's own licence. PyMuPDF stays the
fallback if the done test can't be met without it.

## Recommended pipeline

1. **Extract, locally, out of process.** `corvus book extract <file.pdf>
   [--pages a-b]` runs a pinned Python program (`tools/pdf-extract/`, a uv
   lockfile, run with `execFile` and argument arrays). It uses pypdfium2 for
   glyphs, Heron (ONNX) for layout and the generic rules, with PyMuPDF as the
   fallback. It reads the PDF and writes a staging folder under the data
   dir: the transcription folder (`chapters/NN-<slug>.md`, `assets/chNN/`)
   plus `extract.json`. That file records, for each block, its page, bbox,
   the rule that classed it, and every excluded span with its reason.
   _Why:_ `book add` and the Reader stay as they are (ADR-0013 said ingest
   "will produce the same folder"). Python stays outside the server process,
   and the engine can be swapped later.
2. **Generic rules, no per-book config.** The rules are:
   - the code-font test;
   - heading style ranks, with one style always at one level;
   - the body edge per page parity;
   - the hyphen vocabulary;
   - merging layout boxes that share a baseline;
   - caption-led figure crops;
   - code language tags and inline code in table cells;
   - page numbers, from `/PageLabels` when present, otherwise from footer
     numbers fitted to PDF pages with blanks and openers inferred.

   Chapters are split from the PDF outline, with `--pages` to override.
   _Why:_ they move code from 89.4% to 97.4% exact and heading levels to
   98.2% with nothing written for this book.
3. **Checks that need no ground truth.** Glyph accounting per page against
   `extract.json`'s exclusions. A second extraction of each code block (word
   positions rebuilt by character pitch), compared on non-whitespace,
   literals and whitespace. Every "Figure N-M" caption has an image and every
   image has a caption. Heading levels don't skip. Page numbers run in order.
   Every code-font span lands in code or inline code. Every table row has
   the same cell count.
   _Why:_ these checks proved the study repo's output, and they don't need
   an accepted copy.
4. **Agent layout pass (optional).** If the user has picked a provider, the
   flagged pages go to it (or the whole book, if they chose that): the page
   image plus the extracted Markdown. Each reply goes through the wording
   check and the checks above. Accepted edits are recorded and replayed on
   re-extraction.
   _Why:_ on the pages tested it fixed most table, margin and spacing
   problems, cost little, and the check caught what it shouldn't have done.
5. **Add, flags and all.** `corvus book add <id> <staging> --chapter NN`
   as today. Open flags don't block it; they go into the book with an image
   of each flagged page. The PDF goes into `original/` beside the extracted
   Markdown, with `origin: {kind: pdf, file, sha256}`.
   _Why:_ a book that is mostly right is worth reading now, and the
   join-back invariant, block ids and `--replace` all carry over unchanged.
6. **Fix in the web app.** The Reader marks each flagged block. Opening one
   shows the page image beside the text, with the agent's diff if it made
   one. The user edits the block, asks the agent to redo it, or accepts it.
   A fix is saved as an override and applied as `--replace` applies a
   chapter, so block ids and asides stay; overrides are replayed on
   re-extraction. A person's edit may change wording: the wording check
   shows the change but doesn't block it.
   _Why:_ neither the rules nor the agent got the heading conventions, and
   only a person can say what a box title is in a given book.
7. **No OCR, no model-written words.** Scanned pages (no text layer) are
   flagged and not extracted.

## Open risks

- **Overfitting to one book.** The rules were tuned on one No Starch book
  (InDesign, TheSansMono, Futura heads, a wide outer margin). A LaTeX book,
  two-column pages, code in a proportional font or code set as images would
  break them. The milestone needs a held-out PDF from another publisher
  before it is called done.
- **The permissive stack is partly unmeasured.** Heron with the rules is
  measured. Heron on ONNX, the rules ported to pypdfium2, and tables without
  torch are not. Any of them could cost points, and that is what the PyMuPDF
  fallback is for.
- **A second runtime.** Python 3.12 and uv, kept up to date beside Node. The
  install is small with ONNX and about 1.6 GB if TableFormer keeps torch.
  It's needed only for `book extract`, and Corvus starts without it.
- **The agent pass.**
  - It changed one heading level wrongly and made a box label a heading. The
    style-consistency check catches the first; the second stays a flag.
  - Providers need image input.
  - Models change over time. Replaying recorded edits keeps re-extraction
    stable.
  - The wording check's markup rules are new code and need tests of their
    own.
- **Figures drawn as vectors.** Half of the residual flags. A caption-led
  crop (union of drawings above a "Figure N-M" caption) may fix most of
  them. It isn't in the prototype.
- **Callout glyphs.** This book marks code callouts with a dingbat font's
  `¶·¸¹`. Another book's callouts will look different and may need a rule
  of their own.
- **The accepted copy as the yardstick.** It is human-reviewed but not
  proofread character by character ("not exhaustive … proofreading"). Where
  the generic output and the accepted copy differ, the PDF decides.
- **Whole-book PDFs.** The study repo only has PDFs cut per chapter (pypdf,
  one outline entry, no page labels). Splitting chapters from a full PDF's
  outline is untested.

## Done test

Ingest `pdfs/06-overview-of-filesystems-and-files.pdf` through Corvus, on a
copy of the data dir, into a new book `sysprog-pdf`. Diff its `ch06` against
`sysprog-book`'s, with block markers, the Contents list and the accepted
copy's editorial lines stripped. It passes when:

- the 13 sections have the same slugs, titles and printed page ranges, and
  the 64 `book-page-N` anchors and every heading anchor match;
- all 51 headings are found at the right level;
- the 4 tables have the same rows and columns, cell F1 is at least 0.95, and
  there are no false tables;
- at least 108 of 112 code blocks are exact, and every block that isn't is
  on the flag list;
- for the chapter, word recall is at least 0.999 and precision at least
  0.995;
- all 9 figures are on the right pages, and a person confirms the crops;
- every other difference is on the flag list or explained in the done-test
  notes;
- run again with the agent pass on (any provider that takes images): no
  score in the diff is lower than without it, and every refused edit is
  listed;
- on a phone, "Filesystem Structure" in `sysprog-pdf` reads like
  `sysprog-book`: page numbers, figures, code and asides;
- a flagged block fixed in the web app keeps its block id and its aside, and
  the fix survives a re-extract and `--replace`.

Also: run a held-out PDF from another publisher through `book extract`,
record how many flags it raises and how long fixing them takes, and add it.

## Decisions

The author decided on 2026-12-01:

- Corvus is open source and each user runs it on their own hardware.
- Pages may go to an LLM provider that the user picks. What a user adds,
  and where they send it, is their responsibility; Corvus doesn't police
  uploads.
- An agent may change layout as long as it doesn't change the wording.
- Corvus is licensed Apache-2.0.
- The extractor uses the permissive stack (pypdfium2 + Heron + the rules),
  with PyMuPDF as the fallback.
- Python is allowed for `book extract` only, as an out-of-process program
  with pinned dependencies. Heron's ONNX export leaves a Node port open.
- The agent pass is off until the user picks a provider, then covers
  flagged pages, with the whole book as an option.
- Open flags don't block `book add`. The Reader marks flagged blocks and the
  user fixes them in the web app; fixes keep block ids and asides.

## Method

Scratch directory (session scratchpad, outside both repos and the data dir):

- `scripts/`: runners, `score.py`, `compare.py`, `summarize_all.py`,
  `residuals.py`, `tally_corrections.py`. The Heron run is
  `run_heron.sh`, `heron_dump.py` and `heron_to_layout.py`; the pypdfium2
  probe is `pdfium_mono_probe.py`; the agent test is `page_issues.py`,
  `llm_prepare.py`, `llm_run.py` and `llm_eval.py`.
- `llm/system-prompt.md` and `llm/jobs/`: the page images, inputs and
  replies.
- `generic/`: the prototype, made by `make_generic.py` from a copy of the
  study repo's engine.
- `node/`: the probes.
- `runs/<tool>/<chapter>/`: outputs and `score.json`, including
  `heron-generic` and `llm-sonnet`.
- `out/`: the tables, including `llm-eval-sonnet.json`.

Models, venvs and caches stayed there too. MinerU's home directory was
redirected there and its telemetry turned off. The scripts, `generic/`, the
system prompt and the result tables were then copied to
`~/Projects/corvus-pdf-research/` on the author's machine, without book
text, page images, models or venvs; the scratch directory itself was
temporary.

`score.py` parses both sides with markdown-it, page by page. Before scoring,
it strips the reference's pipeline additions (block markers, editorial
labels, the Contents list).

- **Words recall / precision:** multiset word overlap.
- **Order:** Indel similarity over document-order tokens.
- **Inline code:** recall of the reference's inline code spans.
- **Code blocks exact:** blocks equal after dedent and trailing-space trim.
- **Code lines exact:** recall of exact code lines.
- **Tables:** mean cell F1 over reference tables; false = candidate tables
  with no reference table on that page.
- **Figures:** images on the reference figure's page.
- **Headings:** found = title recall; level = exact level; `##` sections =
  the count the section split would produce.
- **Pages:** share of words attributed to the right page.
- **s/page:** wall time over pages, model load included.

## Sources

Checked 2026-12-01.

- PyMuPDF4LLM and pymupdf-layout: [PyPI pymupdf4llm](https://pypi.org/project/pymupdf4llm/),
  [PyPI pymupdf-layout](https://pypi.org/project/pymupdf-layout/) (licence per
  version from the PyPI JSON API), [GitHub](https://github.com/pymupdf/pymupdf4llm),
  [Artifex: layout in PyMuPDF4LLM](https://artifex.com/blog/introducing-the-new-pymupdf4llm-now-including-layout),
  [Artifex: tables in 1.28](https://artifex.com/blog/enhanced-table-extraction-in-pymupdf4llm-1-28),
  [PolyForm Noncommercial 1.0.0](https://spdx.org/licenses/PolyForm-Noncommercial-1.0.0.html)
- Docling: [PyPI](https://pypi.org/project/docling/),
  [Heron report, arXiv 2509.11720](https://arxiv.org/abs/2509.11720),
  [Heron model card](https://huggingface.co/docling-project/docling-layout-heron),
  [Heron ONNX](https://huggingface.co/docling-project/docling-layout-heron-onnx),
  [TableFormer weights](https://huggingface.co/docling-project/docling-models),
  [granite-docling-258M](https://huggingface.co/ibm-granite/granite-docling-258M)
- pypdfium2: [PyPI](https://pypi.org/project/pypdfium2/)
- Licences: [GNU AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html),
  [FSF GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#MereAggregation)
- Marker: [PyPI](https://pypi.org/project/marker-pdf/),
  [releases](https://github.com/datalab-to/marker/releases),
  [Marker 2 benchmarks (MarkTechPost, 2026-07-24)](https://www.marktechpost.com/2026/07/24/datalab-marker-v2-vs-mineru-docling-and-liteparse-benchmark-breakdown/)
- MinerU: [PyPI](https://pypi.org/project/mineru/),
  [releases](https://github.com/opendatalab/MinerU/releases),
  [MinerU2.5, arXiv 2509.22186](https://arxiv.org/pdf/2509.22186)
- LiteParse: [npm](https://www.npmjs.com/package/@llamaindex/liteparse),
  [docs](https://developers.llamaindex.ai/liteparse/),
  [LlamaIndex benchmark, September 2026](https://www.llamaindex.ai/blog/liteparse-updates-september-2026)
- mupdf.js: [npm](https://www.npmjs.com/package/mupdf),
  [docs](https://mupdfjs.readthedocs.io/en/latest/getting-started/index.html)
- pdf.js: [npm](https://www.npmjs.com/package/pdfjs-dist),
  [API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)
- Benchmarks: [OmniDocBench](https://github.com/opendatalab/OmniDocBench),
  [PaddleOCR-VL-1.6, arXiv 2606.03264](https://arxiv.org/pdf/2606.03264)
