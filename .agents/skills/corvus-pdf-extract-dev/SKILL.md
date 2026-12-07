---
name: corvus-pdf-extract-dev
description: >-
  Workflow for developing and testing the Python PDF extractor in
  tools/pdf-extract/ and its integration with apps/server/src/books/split.ts.
  Use when changing PDF layout/text extraction, checks, wording verification,
  or book chapter splitting.
---

# PDF Extractor Development

`tools/pdf-extract/` is an isolated Python 3.12 (`>=3.12,<3.13`) `uv` project.
Its tests are **not** run by `pnpm check`; CI runs them via
`.github/workflows/pdf-extract.yml` whenever `tools/pdf-extract/**` or
`apps/server/src/books/split.ts` changes.

## Key invariants

- Keep all Python code inside `tools/pdf-extract/`. The Node server invokes it
  only via `execFile` (`uv run --project tools/pdf-extract pdf-extract ...`, or
  `CORVUS_PDF_EXTRACT`) and parses JSON/files from disk.
- Dependencies are pinned in `tools/pdf-extract/uv.lock` (permissive licenses
  only). Use `uv sync` / `uv lock` inside `tools/pdf-extract/`.
- The Heron ONNX layout model caches under `~/.cache/corvus/models/`. Unit tests
  use small synthetic inputs and must pass without downloading the model.
- `tests/test_donetest.py` shells out to Node on `apps/server/src/books/split.ts`
  (chapter splitting + block-ID preservation), so changes to `books/split.ts` must be
  verified with `pytest` as well as `pnpm check`.

## Key modules (`tools/pdf-extract/pdf_extract/`)

- `cli.py` — CLI entrypoints (`extract`, `outline`, `render`, `agent-check`, `wording-check`)
- `extract.py`, `layout.py`, `glyphs.py`, `text.py`, `tables.py`, `rules.py` — extraction pipeline
- `checks.py` — post-extraction flag checks (`flags.json`)
- `wording.py` — invariant checker for agent passes and Reader block redos
- `donetest.py` / `mdscore.py` — reference-chapter diff and scoring helpers

## Verification

1. Run the Python unit tests:
   ```sh
   cd tools/pdf-extract && uv run pytest
   ```
2. When tuning extraction quality against a reference book or chapter, run:
   ```sh
   cd tools/pdf-extract && uv run python -m pdf_extract.donetest <book-or-chapter.md>
   ```
3. If `apps/server/src/books/split.ts` or server ingest code changed, also run:
   ```sh
   pnpm check
   ```
4. Update `docs/design.md` (under `Books from PDFs`) if CLI flags, check types,
   or output formats change.
