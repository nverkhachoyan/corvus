# Milestone 13 working plan: books from PDFs in the web app

Delete this file when the milestone is done ([AGENTS.md](../../AGENTS.md)).
Decision: [ADR-0018](../adrs/0018-books-from-pdfs-in-the-web-app.md).

Writes are tested on the copy data dir `~/corvus-spike/m12-data`, with copy
servers on 4322 (API) and 5174 (web), never the live one.

## Phase 0: Plan and decision

- [x] This plan, ADR-0018 (Proposed), the milestone in `docs/roadmap.md`
- [x] ADR-0016 superseded in part; the vision's background-jobs non-goal
- [x] The author's OK on ADR-0018's decisions

**Exit:** the author has agreed to the decisions, or they are amended here
and in the ADR.

## Phase 1: Extractor

- [x] `pdf-extract outline <file.pdf>`: page count and proposed chapters
      (number, title, first, last), without loading the layout model
- [x] `extract --chapters <file.json>`: a list of chapters in one run,
      checked to lie inside the PDF and not overlap
- [x] Progress on stderr, one JSON line per page read and per chapter
      written: `{"progress": {"phase": "pages", "done": n, "total": m}}`
- [x] Tests for the chapter list and outline proposal

**Exit:** `uv run pytest` passes; `outline` on the Metamorphosis PDF returns
in under a second; `extract --chapters` with 4–30, 31–58, 59–87 writes three
chapters and prints progress.

## Phase 2: Jobs on the server

- [x] `sources/books.ts`: create a job from uploaded bytes, read and write
      `job.json` state (status, chapters, options, summary, error, target,
      timestamps), list jobs, clear a job's output before a re-run, delete
      jobs older than 7 days; CLI jobs read as `extracted`
- [x] `ingest.ts`: the runner, one job at a time; extract with progress read
      from stderr, then the optional agent pass; cancel; on start, mark
      `extracting` jobs failed
- [x] Page images for the review: render on request, cached in the job
- [x] Re-extract: a job from a PDF book's `original/`, with the chapter's
      range from its page markers and the target set
- [x] Unit tests with a fake extractor

**Exit:** `pnpm check` passes; the runner's tests cover progress, refusal of
a second job, cancel, restart, and a re-run replacing the output only on
success.

## Phase 3: HTTP

- [x] `POST /api/ingest` (raw PDF, 100 MB limit), `GET /api/ingest`,
      `GET /api/ingest/:job`, `POST /api/ingest/:job/extract` (saves the
      chapters and options it starts with), `POST /api/ingest/:job/cancel`,
      `GET /api/ingest/:job/pages/:n`, `DELETE /api/ingest/:job`
- [x] `POST /api/ingest/:job/add`: title, author, book id, notebook (or a new
      notebook's name); adds every chapter, or replaces the target's; deletes
      the job
- [x] `POST /api/notebooks/:nb/books/:id/chapters/:ch/reextract`
- [x] Shared DTOs in `packages/shared`; `app.test.ts` cases

**Exit:** `pnpm check` passes; on the copy server, curl uploads the
Metamorphosis PDF, sets three chapters, extracts with progress, and adds the
book to a new notebook.

## Phase 4: Web, upload to Reader

- [x] `api/ingest.ts` hooks (upload, job, jobs, update, extract, cancel,
      add, delete), polling while `extracting`
- [x] "Book from a PDF" in Add source: pick a file, upload, go to the job
      page
- [x] Route `/n/$notebookId/books/new/$jobId`: the job page, mobile-first
- [x] Chapter review: rows with number, title, first and last page, page
      images; add and remove; `pdfJob.logic.ts` (rows, stages, progress,
      names) with unit tests, and the check shared from `@corvus/shared/ingest`
- [x] Options: agent pass off by default; flagged or all; providers with
      `images`
- [x] Progress and failure states; Start again after a failure
- [x] Add: title, author, id, notebook or a new one; opens the Reader
- [x] Browser test in the style of `features/reader/book.browser.test.tsx`

**Exit:** `pnpm check` passes; on 5174 at 390px, the Metamorphosis PDF goes
from upload to the Reader with three chapters.

## Phase 5: Re-extract and cleanup in the web

- [ ] "Re-extract from the PDF" on a PDF book's chapters in the Reader's
      contents; the job page in replace mode
- [x] Unfinished jobs in Add source, with status, age, open and delete
- [ ] Browser tests

**Exit:** `pnpm check` passes; on the copy server, a fixed block's fix and
block ids survive a re-extract from the UI.

## Phase 6: Docs and done test

- [ ] `docs/design.md` (Books from PDFs, Data model), `docs/ui.md`,
      AGENTS.md if a rule changes; parking-lot entries for ideas that came up
- [x] ADR-0018 Accepted
- [ ] Done test on the copy server at phone width

**Exit:** the roadmap's done test passes and is ticked; this plan is
deleted.
