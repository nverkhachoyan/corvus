/**
 * Books from PDFs in the web app: the runner that extracts one job at a time in the
 * background, adding a job's chapters as a book, and jobs that re-extract a chapter of a book.
 * Every write to a job or a book goes through `sources/books.ts` and `addBook`.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import {
  chapterProblems,
  type IngestAddRequest,
  type IngestAddResult,
  type IngestChapter,
  type IngestExtractRequest,
  type IngestJobDto,
  type IngestProgress,
  sameChapters,
} from '@corvus/shared/ingest'
import { addBook, addBookChapters } from '../books/add.ts'
import { agentPass, readJobEdits, readJobSplits, splitJobChapters } from '../books/agent.ts'
import { listEdits, listOverrides } from '../books/flags.ts'
import { BOOK_META_FILE, parseBookMeta } from '../books/meta.ts'
import { createNotebook, deleteNotebook, getNotebook } from '../notebooks/notebooks.ts'
import {
  assertNewSourceId,
  deleteSource,
  getSource,
  loadSource,
  type OwnedDirs,
} from '../registry.ts'
import {
  createIngestJob,
  type ExtractorCommand,
  type IngestJob,
  pdfPageRange,
  readBookPdf,
  readIngestJob,
  removeIngestJob,
  runJobExtraction,
  updateIngestJob,
} from '../sources/books.ts'

/** Jobs not updated for this long are deleted when the server starts. */
export const STALE_JOB_MS = 7 * 24 * 60 * 60 * 1000

/** Another job is extracting; one runs at a time. */
export class IngestBusyError extends Error {
  readonly jobId: string
  constructor(jobId: string) {
    super(`Another PDF is being extracted (${jobId}). Start this one when it's done.`)
    this.jobId = jobId
  }
}

export type IngestRunner = {
  /** Saves the chapters and options and starts extracting. Throws when another job runs. */
  start(id: string, request: IngestExtractRequest): Promise<IngestJob>
  /** The running job's progress, or null when that job isn't running. */
  progress(id: string): IngestProgress | null
  /** The id of the running job. */
  running(): string | null
  /** Stops a running job (it becomes failed, "Cancelled"); false when it wasn't running. */
  cancel(id: string): Promise<boolean>
  /** Resolves when the running job, if any, has finished. */
  idle(): Promise<void>
}

export function createIngestRunner(deps: {
  db: DatabaseSync
  dataDir: string
  providers: readonly ChatProvider[]
  extractor?: ExtractorCommand
}): IngestRunner {
  type Current = {
    id: string
    controller: AbortController
    progress: IngestProgress
    done: Promise<void>
  }
  let current: Current | null = null
  const runningId = (): string | null => current?.id ?? null

  async function settle(id: string, change: Parameters<typeof updateIngestJob>[2]): Promise<void> {
    // The job may have been deleted while it ran.
    await updateIngestJob(deps.dataDir, id, change).catch(() => {})
  }

  async function run(job: IngestJob, request: IngestExtractRequest, cur: Current): Promise<void> {
    const signal = cur.controller.signal
    try {
      const summary = await runJobExtraction({
        job,
        chapters: request.chapters,
        signal,
        extractor: deps.extractor,
        onProgress: (p) => {
          cur.progress = p
        },
      })
      let error: string | null = null
      let agentSummary: IngestJob['state']['agentSummary'] = null
      if (request.agent) {
        const provider = deps.providers.find((p) => p.id === request.agent?.provider)
        cur.progress = { phase: 'agent', done: 0, total: 0 }
        try {
          if (!provider?.complete) throw new Error(`${request.agent.provider} can't take images`)
          const target = job.state.target
          const pass = await agentPass({
            job,
            provider,
            model: request.agent.model ?? undefined,
            pages: request.agent.pages,
            recorded: target
              ? listEdits(deps.db, target.book).filter((e) => e.status === 'accepted')
              : [],
            fixed: target ? listOverrides(deps.db, target.book) : [],
            extractor: deps.extractor,
            signal,
            onPage: (done, total) => {
              cur.progress = { phase: 'agent', done, total }
            },
          })
          const splitPass = await splitJobChapters({
            job,
            provider,
            model: request.agent.model ?? undefined,
            signal,
          }).catch((err) => {
            if (signal.aborted) throw err
            return { chapters: new Map(), costUsd: 0 }
          })
          agentSummary = {
            pages: pass.pages,
            accepted: pass.accepted,
            unchanged: pass.unchanged,
            refused: pass.refused.length,
            costUsd: pass.costUsd + splitPass.costUsd,
          }
        } catch (err) {
          if (signal.aborted) throw err
          // The extraction stands; the note says why the agent's edits aren't in it.
          error = `The agent pass failed: ${message(err)}`
        }
      }
      await settle(job.id, {
        status: 'extracted',
        summary,
        extracted: request.chapters,
        agentSummary,
        error,
      })
    } catch (err) {
      await settle(job.id, { status: 'failed', error: signal.aborted ? 'Cancelled' : message(err) })
    }
  }

  return {
    async start(id, request) {
      if (current) throw new IngestBusyError(current.id)
      const job = await readIngestJob(deps.dataDir, id)
      const problems = chapterProblems(request.chapters, job.state.pageCount)
      if (problems.length > 0) throw new Error(problems.join('\n'))
      const target = job.state.target
      if (
        target &&
        (request.chapters.length !== 1 || request.chapters[0]?.number !== target.chapter)
      ) {
        throw new Error(`A re-extract has one chapter, ${target.chapter}`)
      }
      if (request.agent) {
        const provider = deps.providers.find((p) => p.id === request.agent?.provider)
        if (!provider?.complete) throw new Error(`${request.agent.provider} can't take page images`)
      }
      // Checked again after the await above: another start may have won meanwhile.
      const winner = runningId()
      if (winner) throw new IngestBusyError(winner)
      const cur: Current = {
        id,
        controller: new AbortController(),
        progress: { phase: 'pages', done: 0, total: pageTotal(request.chapters) },
        done: Promise.resolve(),
      }
      current = cur
      let started: IngestJob
      try {
        started = await updateIngestJob(deps.dataDir, id, {
          status: 'extracting',
          chapters: request.chapters,
          agent: request.agent,
          error: null,
        })
      } catch (err) {
        current = null
        throw err
      }
      cur.done = run(started, request, cur).finally(() => {
        if (current === cur) current = null
      })
      return started
    },
    progress(id) {
      return current?.id === id ? current.progress : null
    },
    running() {
      return current?.id ?? null
    },
    async cancel(id) {
      const cur = current
      if (cur?.id !== id) return false
      cur.controller.abort()
      await cur.done
      return true
    },
    async idle() {
      await current?.done
    },
  }
}

function pageTotal(chapters: readonly IngestChapter[]): number {
  return chapters.reduce((n, c) => n + c.last - c.first + 1, 0)
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** A job as the web app sees it. */
export function ingestJobDto(job: IngestJob, progress: IngestProgress | null): IngestJobDto {
  const s = job.state
  return {
    id: job.id,
    file: job.pdf.file,
    pdfTitle: s.pdfTitle ?? null,
    pdfAuthor: s.pdfAuthor ?? null,
    pageCount: s.pageCount,
    outline: s.outline,
    status: s.status,
    chapters: s.chapters,
    extracted: s.extracted,
    agent: s.agent,
    progress: s.status === 'extracting' ? progress : null,
    summary: s.summary && {
      chapters: s.summary.chapters.map((c) => ({
        number: c.number,
        title: c.title,
        blocks: c.blocks,
        figures: c.figures,
      })),
      flags: s.summary.flags,
      seconds: s.summary.seconds,
    },
    agentSummary: s.agentSummary,
    error: s.error,
    target: s.target,
    createdAt: job.createdAt,
    updatedAt: s.updatedAt,
  }
}

const BOOK_ID = /^[a-z0-9][a-z0-9-]*$/

/**
 * Adds an extracted job as a book: every chapter in page order into a new book, or,
 * for a re-extract, its one chapter in place of the book's (as `--replace`). Deletes the job.
 * A new book that fails part-way is removed again, and so is a notebook made for it.
 */
export async function addJobBook(
  db: DatabaseSync,
  input: {
    dataDir: string
    dirs: OwnedDirs
    jobId: string
    request: IngestAddRequest
    runner: IngestRunner
  },
): Promise<IngestAddResult> {
  if (input.runner.running() === input.jobId) throw new Error('This job is still extracting')
  const job = await readIngestJob(input.dataDir, input.jobId)
  const { state } = job
  if (state.status !== 'extracted' || !state.extracted) {
    throw new Error('Extract the chapters first')
  }
  if (!sameChapters(state.chapters, state.extracted)) {
    throw new Error('The chapters changed since they were extracted; extract them again first')
  }
  const edits = await readJobEdits(job)
  const splitsByChapter = await readJobSplits(job)
  const flagsOf = (r: { flags: { open: number } }) => r.flags.open

  if (state.target) {
    const record = getSource(db, state.target.book)
    if (record?.kind !== 'book') throw new Error(`Unknown book: ${state.target.book}`)
    const result = await addBook(db, {
      id: record.id,
      notebookId: record.notebookId,
      folder: job.folder,
      chapter: state.target.chapter,
      booksDir: input.dirs.booksDir,
      replace: true,
      pdf: job.pdf,
      edits,
      splits: splitsByChapter.get(`ch${state.target.chapter}`),
    })
    await removeIngestJob(input.dataDir, job.id)
    return {
      notebookId: record.notebookId,
      bookId: record.id,
      chapters: [result.chapter],
      flags: flagsOf(result),
    }
  }

  const { bookId, title, author } = input.request
  if (!BOOK_ID.test(bookId)) throw new Error(`A book id is lowercase letters, digits and -`)
  if (!title.trim()) throw new Error('A book needs a title')
  let notebookId = input.request.notebookId
  let madeNotebook = false
  if (input.request.notebookName?.trim()) {
    notebookId = createNotebook(db, { name: input.request.notebookName }).id
    madeNotebook = true
  } else if (!notebookId || !getNotebook(db, notebookId)) {
    throw new Error(`Unknown notebook: ${notebookId ?? ''}`)
  }
  try {
    assertNewSourceId(db, bookId, notebookId)
    const added = await addBookChapters(db, {
      id: bookId,
      notebookId,
      folder: job.folder,
      chapters: [...state.extracted]
        .sort((a, b) => a.first - b.first)
        .map((chapter) => chapter.number),
      title: title.trim(),
      author: (author ?? '').trim(),
      booksDir: input.dirs.booksDir,
      pdf: job.pdf,
      edits,
      splitsByChapter: splitsByChapter.size > 0 ? splitsByChapter : undefined,
    })
    await removeIngestJob(input.dataDir, job.id)
    return { notebookId, bookId, chapters: added.chapters, flags: added.flags }
  } catch (err) {
    if (getSource(db, bookId)?.notebookId === notebookId) {
      await deleteSource(db, bookId, input.dirs).catch(() => {})
    }
    if (madeNotebook) await deleteNotebook(db, notebookId, input.dirs).catch(() => {})
    throw err
  }
}

/**
 * A job that extracts one chapter of a PDF book again, from the PDF in the book's
 * `original/`, with the chapter's PDF pages read from its page markers.
 */
export async function createReextractJob(
  db: DatabaseSync,
  input: { dataDir: string; bookId: string; chapter: string; extractor?: ExtractorCommand },
): Promise<IngestJob> {
  const record = getSource(db, input.bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${input.bookId}`)
  const source = await loadSource(db, input.bookId)
  const meta = parseBookMeta(await source.read(BOOK_META_FILE))
  const pdfFile = meta.origin?.kind === 'pdf' ? meta.origin.file : null
  if (!pdfFile) throw new Error(`${input.bookId} wasn't added from a PDF`)
  const number = input.chapter.replace(/^ch/, '')
  const chapter = meta.chapters.find((c) => c.id === `ch${number}`)
  if (!chapter) throw new Error(`${input.bookId} has no ${input.chapter}`)
  let text = ''
  for (const file of [chapter.front, ...chapter.sections.map((s) => s.file)]) {
    text += await source.read(file)
  }
  const range = pdfPageRange(text)
  if (!range) throw new Error(`${chapter.id} has no PDF page markers`)
  const bytes = await readBookPdf(record.rootPath, pdfFile)
  const job = await createIngestJob({
    dataDir: input.dataDir,
    name: pdfFile,
    bytes,
    target: { book: record.id, chapter: number, notebookId: record.notebookId },
    extractor: input.extractor,
  })
  return updateIngestJob(input.dataDir, job.id, {
    chapters: [{ number, title: chapter.title, ...range }],
  })
}
