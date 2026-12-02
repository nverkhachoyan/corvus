# ADR-0018: Books from PDFs in the web app

**Status:** Accepted

**Date:** 2026-12-01

## Context

[ADR-0016](0016-books-from-pdfs.md) turns a PDF into a book from the CLI:
`corvus book extract` writes a job under `<data dir>/ingest/<job>/`, and
`corvus book add --job` adds one chapter from it. It left web upload for
later. The author studies on a phone, where there is no CLI.

Three things make the CLI flow awkward to carry over as it is:

- **Extraction takes time.** The held-out PDF (84 pages) took 23 s; a long
  chapter with the agent pass takes minutes. A request can't wait that long
  over a tunnel, and the vision lists background jobs as a non-goal.
- **Outlines can be junk.** The held-out PDF's outline is production
  bookmarks ("CUERPO IN"), so its chapters had to be set by page range
  (4–30, 31–58, 59–87). The CLI does this with `--pages`, one chapter per
  run.
- **The extractor works out its rules across every page it is given** (the
  code font, heading styles, body edges, hyphen vocabulary). A run over three
  chapters and three runs over one chapter each can differ.

Jobs already have a folder and a `job.json`, written only by
`sources/books.ts`. The web app polls for git status and running chat
turns; only the chat stream itself uses SSE.

## Decision

- **A PDF is uploaded from Add source and becomes an ingest job, not a
  source.** "Book from a PDF" in the Add source dialog sends the file as the
  request body (`POST /api/ingest`, `Content-Type: application/pdf`), at most
  100 MB, and it must start with `%PDF-`. `sources/books.ts` writes it to
  `<data dir>/ingest/<job>/pdf/<name>`, as `extractPdf` does today. It isn't
  an upload in the ADR-0006 sense: nothing is a source until the book is
  added. The dialog's file picker and name check are reused.
- **Job state lives in the job's `job.json`; there is no table and no
  migration.** It holds the status (`ready`, `extracting`, `extracted`,
  `failed`), the chapter list, the options, the last summary or error, an
  optional target (`{book, chapter}` for a re-extract) and timestamps.
  `sources/books.ts` stays the only writer. Progress (`phase`, `done`,
  `total`) is kept in memory for the running job and merged into what the API
  returns. Jobs made by the CLI read as `extracted`.
- **Chapters are proposed before extraction, from a fast `outline`
  command.** `pdf-extract outline` reads the PDF's outline and page count
  without the layout model (well under a second) and proposes chapters: the
  outline's top-level entries, or one chapter for the whole PDF. The review
  happens on that proposal, so a junk outline costs nothing to correct.
- **The chapter review edits numbers, titles and first and last PDF
  pages.** Each chapter is a row with a number, a title and two page fields,
  with a small image of its first and last page beside them so the user can
  see that the range starts and ends in the right place. Chapters can be
  added and removed. Ranges must lie inside the PDF and not overlap; gaps are
  allowed (front and back matter). The extractor takes the whole list in one
  run (`extract --chapters <file.json>`), so the rules are worked out across
  the chapters as one book.
- **Extraction runs in the background, one job per server.** The server runs
  the extractor with `execFile` and argument arrays, as before, and reads
  progress lines (`{"progress": …}` on stderr) as they come. The optional
  agent pass runs in the same job after extraction. A second job asked to
  start while one runs is refused with a 409 that names the running one;
  there is no queue. A running job can be cancelled, which kills the
  extractor.
- **The browser polls.** The job page refetches the job every second while
  it is `extracting` and stops when it isn't, as running chat turns do. A
  reload, or another device, finds the job where it is.
- **A server restart fails a running job.** On start, any job still marked
  `extracting` becomes `failed` with "Interrupted by a server restart". The
  PDF and the chapter list stay, so it can be started again in a tap.
- **Editing the chapter list after extraction re-runs the whole job.** Since
  the rules span every chapter, a change to any range, number or title
  extracts the job again from its PDF; the previous output is replaced only
  when the new run succeeds.
- **The agent pass is an option of the job.** Off by default. When on, the
  user picks flagged pages or all, and a provider whose `images` is true
  (with its model). It behaves as `book extract --agent` does.
- **Adding takes a title, an author, a book id and a notebook.** The id is
  the title's slug, editable. The notebook is the current one by default, or
  a new one named on the spot. The server adds every chapter of the job with
  `addBook`, in order, then deletes the job. The web app opens the book in
  the Reader, where its flags are marked as today.
- **Re-extracting a chapter of a PDF book starts a job from the book.** The
  Reader's contents page offers "Re-extract from the PDF" on each chapter of
  a book whose origin is a PDF. It makes a job from the PDF in the book's
  `original/`, with that chapter's range read from its page markers
  (`full-pdf-page`), and the target set. The same job page reviews the range
  and options; its last step replaces the chapter (`addBook` with `replace`),
  so recorded agent edits and fixes are replayed and block ids kept. The
  agent pass skips pages that a recorded edit or fix covers, as `--book`
  does.
- **Jobs are deleted when their book is added, by hand, or after 7 days.**
  Add source lists unfinished jobs with their status and age; each can be
  opened or deleted (deleting a running job cancels it first). On start, the
  server deletes jobs not updated for 7 days.

This supersedes ADR-0016 in part: "Web upload of a PDF is left for later;
extraction starts from the CLI" no longer holds. The CLI flow stays as it is.
It also bends the vision's non-goal on background jobs, for this one kind of
job.

## Consequences

- A book can go from a PDF on a phone to the Reader without a terminal; the
  CLI and the web share the job folder and `addBook`.
- No migration. Job state is files the one writer already owns, and a job is
  as durable as its folder. Losing a running job to a restart costs a re-run,
  not data.
- One job at a time keeps the server's CPU and memory use bounded by one
  extractor process. A second upload still works; only its extraction waits
  for the user to start it again.
- Re-extracting a single chapter works out the rules from that chapter's
  pages alone, which may differ slightly from a run over the whole book.
  Replays and flags absorb most of that; what's left shows as new flags.
- A 100 MB request body is held in memory while it is written out.
- Background jobs stay out of scope elsewhere: podcasts and generation on
  commit still need their own decision.
