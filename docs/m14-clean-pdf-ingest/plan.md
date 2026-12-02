# Milestone 14: Clean, Fast, Resilient PDF-to-Book Pipeline

## Goal

Drop any born-digital PDF (a 964-page textbook, a research paper, or a manual)
into Corvus and get a clean, properly structured Markdown book in seconds —
with no collapsed chapters, no raw slug titles, no prose cropped into PNGs, no
O(N²) disk rewrites, no runaway provider retries, and a fast 1-click upload
flow.

## Problems Observed on `System Programming in Linux.pdf` (964 pp.)

1. **Matrix-scaled font sizes collapsed Chapter 2:** `FPDFText_GetFontSize()`
   returns `1.00` on ch02 headings, so `rules.heading_levels()` assigned all 31
   headings level 6 (`######`) and dumped the entire 42-page chapter into one
   104 KB file (`ch02/01-object-libraries.md`).
2. **Raw slug chapter titles:** Outline bookmarks like `01-core-concepts` were
   copied verbatim into `book.yaml`, the left rail (`ch01 01-core-concepts`),
   and chapter headings.
3. **Shaded text sidebars cropped as figures & callouts in TOC:** Bordered
   callout boxes (e.g. ch01 p. 4 `THE SCANF() FUNCTION`) were classified as
   `picture` boxes, cropping prose into PNGs and hiding it from search;
   meanwhile `NOTE` / `N OTE` labels became `####` TOC headings.
4. **Brittle, Claude-only agent pass:** Only Claude Code implements
   `complete()` with images. When Claude hit its quota limit on ch03 p. 140,
   `agentPass()` fired 64 more failed invocations and logged 64 bogus
   `refused` rows. Also, 29 of 87 open flags were routine line-end hyphens
   (`coherent`, `country`, `resembles`).
5. **O(N²) writes on book add and block fixes:** `addJobBook()` calls
   `addBook()` 22 times in a loop, reading and rewriting the entire growing
   book directory (up to 39 MB including the 5.9 MB PDF) and re-indexing on
   every chapter (~450 MB I/O). `overrideBlock()` rewrites all 39 MB for one
   block fix.
6. **Heavy upload ceremony & noisy inline flags:** 4-stage wizard requiring an
   Author and exposing `Source id`, plus 87 inline "Check against page N" rows
   interrupting reading while non-flagged blocks have no way to view their PDF
   page.

---

## Plan

### 1. Extractor fixes (`tools/pdf-extract/`)

- **Effective rendered font size (`pdf_extract/glyphs.py`):**
  - When `FPDFText_GetFontSize()` is implausibly small (`<= 2.0` pt) or
    disagrees sharply with rendered glyph box height (`y1 - y0`), compute
    effective size from the glyph's rendered cap/ascent height (or
    `FPDFText_GetMatrix` scale × font size).
  - Add a unit test covering matrix-scaled headings so `ch02` yields proper
    `##` / `###` levels and splits into sections.
- **Human chapter titles (`pdf_extract/extract.py`, `apps/web/src/features/reader/book.logic.ts`):**
  - Capture the opener page's `_display_title` text. When an outline title
    looks like a filename/slug (e.g. `^\d{2}-[a-z0-9-]+$`) or is blank, use the
    display title if present, otherwise humanize the slug (`01-core-concepts` →
    `Core Concepts`, `20-appendix-a-creating-libraries` → `Appendix A: Creating
    Libraries`).
  - Also return PDF `Title` and `Author` metadata from `pdf-extract outline`.
- **Callout / sidebar boxes (`pdf_extract/extract.py`, `pdf_extract/checks.py`):**
  - Before treating a Heron `picture` box as an image, check whether it
    contains body-style prose spans and its drawn objects are only a bounding
    box / background fill (no complex vector paths or embedded raster images).
    If so, demote it to prose (rendered as a Markdown blockquote `> ...`)
    instead of cropping a PNG.
  - Detect short callout labels (`NOTE`, `TIP`, `WARNING`, `CAUTION`,
    spaced-out `N O T E`) and sidebar titles inside shaded boxes; render them
    as bold labels inside the callout rather than `####` TOC headings.
- **Dictionary-backed hyphenation (`pdf_extract/rules.py`, `pdf_extract/checks.py`):**
  - Bundle a compact English wordlist (or `wordfreq`/plain compressed wordlist
    asset in `tools/pdf-extract/`) as a tie-breaker after the PDF's own
    vocabulary: if `left + right` is a standard dictionary word and
    `left-right` is not, join without raising a `hyphen` flag. Keep flags only
    for genuine ambiguities (compounds like `kernel-level`, `read-only`).
- **Wording check for rescued text (`pdf_extract/wording.py`):**
  - Allow replacing an uncaptioned `![Figure on page N](...)` crop with the
    PDF's own text spans inside that box's bounds.

### 2. Resilient, multi-provider agent pass (`apps/server/src/`)

- **Fail fast on provider/quota errors (`book-agent.ts`):**
  - Distinguish **wording refusals** from **provider errors** (non-zero exit,
    quota/rate limit, auth failure, timeout).
  - Abort the remaining agent queue after **2 consecutive provider errors**
    (or immediately on recognizable quota/auth messages), preserve any
    already-accepted pages, and report a clear partial-completion warning
    instead of logging dozens of fake `refused` rows.
- **Add `complete()` image support to ACP providers (`providers/acp.ts`, `providers/gemini.ts`, `providers/grok.ts`):**
  - Implement one-shot `complete()` over ACP `session/prompt` using ACP's
    native `image` content blocks (base64 PNG/JPEG) with no MCP tools attached.
  - Expose `images: true` in `/api/notebooks/:nb/status` for Gemini and Grok
    whenever available, so PDF layout repair works with Gemini Flash or Grok
    as well as Claude Code.

### 3. O(N) book storage & incremental chapter writes (`apps/server/src/`)

- **Batch book creation (`books.ts`, `ingest.ts`, `sources/books.ts`):**
  - Add `addBookChapters()` that builds all chapters in memory, runs one
    atomic `writeBook()` staging pass, writes flags/edits in a single SQLite
    transaction, and runs `indexSource()` **once** at the end.
- **Chapter-scoped updates (`sources/books.ts`, `books.ts`):**
  - Add `writeBookChapter()` so `overrideBlock()` and single-chapter
    `--replace` rewrite only `book.yaml`, `chNN/`, `original/NN-*.md`,
    `assets/chNN/`, and `flags/chNN/` — leaving the stored PDF and all other
    chapters untouched on disk — and re-index only the changed chapter files.

### 4. Fast-path upload UX & on-demand PDF peeking (`apps/server/src/http/`, `apps/web/src/features/pdf/`, `apps/web/src/features/reader/`)

- **Streamlined upload & add flow:**
  - Pre-fill `Title` and `Author` from PDF metadata (falling back to humanized
    filename for Title; **Author becomes optional** — default empty string
    allowed in `books.ts`, `ingest.ts`, and `AddBookForm.tsx`).
  - Hide `Source id` under a collapsible **Advanced** toggle (still editable
    when needed, auto-slugified from Title).
  - On `PdfJobView`, keep the chapter list collapsed behind a compact summary
    ("22 chapters detected from outline · Edit chapters") when the PDF has a
    clean outline, with **Build book** as the primary action; expand
    automatically when there is no outline or the user clicks Edit.
- **On-demand PDF page viewer for any block:**
  - Add `GET /api/notebooks/:nb/books/:id/pages/:page` that renders any PDF
    page on demand (cached under `<book>/pages/` or LRU cache) from
    `original/<file>.pdf`.
  - In `BookSection`, hide inline `FlagRow` banners by default behind a quiet
    header toggle (`N extraction notes`) so reading stays clean, and allow
    opening the PDF page sheet for any flagged or unflagged block.

---

## Verification / Done Test

Run against `/home/nverk/Downloads/System Programming in Linux.pdf` (no Claude
Code required; use Gemini Flash or deterministic extraction):

1. Upload the PDF in the web UI without editing Author or Source ID.
2. Verify outline proposes human chapter titles (`Core Concepts`, `Fundamentals
   of System Programming`, …) and PDF metadata pre-fills Title.
3. Extract and add all 22 chapters:
   - `ch02` splits into proper sections (no 104 KB single-section collapse).
   - `ch01` p. 4 `THE SCANF() FUNCTION` continuation is searchable Markdown
     prose, not a cropped PNG.
   - Open flag count drops by ≥50% (routine dictionary hyphens eliminated).
   - Adding all 22 chapters performs a single book write + single index pass.
4. Simulate a provider quota failure in unit tests: `agentPass` aborts cleanly
   after ≤2 failures and records zero fake wording-refusal rows.
5. Open any section in the Reader: reading view has zero inline flag clutter
   until toggled on, and clicking "View PDF page" renders the exact original
   page on demand.
6. `pnpm check` and `cd tools/pdf-extract && uv run pytest` both pass.
