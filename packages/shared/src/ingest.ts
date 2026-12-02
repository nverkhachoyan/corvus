/**
 * PDF ingest jobs in the web app (ADR-0018): the DTOs the server and the web app share, and the
 * check on a chapter list that both run.
 */

/** A chapter of a job: a two-digit number, a title and 1-based PDF pages, first and last. */
export type IngestChapter = { number: string; title: string; first: number; last: number }

/** The optional agent pass: a provider that takes images, its model, and which pages. */
export type IngestAgentOptions = {
  provider: string
  /** `null` is the provider's default model. */
  model: string | null
  pages: 'flagged' | 'all'
}

export type IngestStatus = 'ready' | 'extracting' | 'extracted' | 'failed'

/** Where a running job is: reading pages, writing chapters, or the agent pass's pages. */
export type IngestProgress = { phase: 'pages' | 'chapters' | 'agent'; done: number; total: number }

/** A re-extract of one chapter of a book (ADR-0018): adding replaces that chapter. */
export type IngestTarget = { book: string; chapter: string; notebookId: string | null }

export type IngestJobDto = {
  id: string
  /** The PDF's file name. */
  file: string
  /** Title from the PDF's document metadata, if present. */
  pdfTitle?: string | null
  /** Author from the PDF's document metadata, if present. */
  pdfAuthor?: string | null
  pageCount: number
  /** Whether the PDF has an outline the chapters were proposed from. */
  outline: boolean
  status: IngestStatus
  /** The chapter list as last saved: proposed, edited, or what was extracted. */
  chapters: IngestChapter[]
  /** The chapters of the last successful extraction; null before one. */
  extracted: IngestChapter[] | null
  agent: IngestAgentOptions | null
  /** Set while the job is extracting. */
  progress: IngestProgress | null
  summary: {
    chapters: { number: string; title: string; blocks: number; figures: number }[]
    flags: number
    seconds: number
  } | null
  agentSummary: {
    pages: number
    accepted: number
    unchanged: number
    refused: number
    costUsd: number
  } | null
  /** Why it failed, or a note on an extraction that worked (an agent pass that didn't). */
  error: string | null
  target: IngestTarget | null
  createdAt: string
  updatedAt: string
}

/** POST /api/ingest/:job/extract: the chapters and options to extract with. */
export type IngestExtractRequest = {
  chapters: IngestChapter[]
  agent: IngestAgentOptions | null
}

/**
 * POST /api/ingest/:job/add: the book to add the job's chapters to. A re-extract job ignores
 * all but replaces its target's chapter. `notebookName` makes a new notebook.
 */
export type IngestAddRequest = {
  bookId: string
  title: string
  author?: string
  notebookId?: string
  notebookName?: string
}

export type IngestAddResult = {
  notebookId: string
  bookId: string
  /** The chapters added or replaced, `chNN`. */
  chapters: string[]
  /** Open flags across them. */
  flags: number
}

/** The largest PDF the web app uploads. */
export const MAX_PDF_BYTES = 100 * 1024 * 1024

/**
 * What is wrong with a chapter list for a PDF of `pageCount` pages, one line each; empty when
 * it can be extracted. Numbers are two digits and distinct, ranges lie inside the PDF and
 * don't overlap. Gaps between chapters are fine (front and back matter).
 */
export function chapterProblems(chapters: readonly IngestChapter[], pageCount: number): string[] {
  const problems: string[] = []
  if (chapters.length === 0) return ['Add at least one chapter']
  const seen = new Set<string>()
  for (const c of chapters) {
    const name = /^\d{2}$/.test(c.number) ? `Chapter ${c.number}` : 'A chapter'
    if (!/^\d{2}$/.test(c.number)) problems.push(`A chapter number is two digits, like 01`)
    else if (seen.has(c.number)) problems.push(`Chapter ${c.number} is listed twice`)
    seen.add(c.number)
    if (!Number.isInteger(c.first) || !Number.isInteger(c.last)) {
      problems.push(`${name} needs a first and a last page`)
    } else if (c.first < 1 || c.last > pageCount) {
      problems.push(`${name}: pages run from 1 to ${pageCount}`)
    } else if (c.first > c.last) {
      problems.push(`${name} ends before it starts`)
    }
    if (c.title.length > 200) problems.push(`${name}: the title is too long`)
  }
  const ordered = [...chapters]
    .filter((c) => Number.isInteger(c.first) && Number.isInteger(c.last))
    .sort((a, b) => a.first - b.first)
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1]
    const b = ordered[i]
    if (a && b && b.first <= a.last) {
      problems.push(`Chapters ${a.number} and ${b.number} share page ${b.first}`)
    }
  }
  return problems
}

/** Whether two chapter lists are the same, in the same order. */
export function sameChapters(
  a: readonly IngestChapter[] | null,
  b: readonly IngestChapter[] | null,
): boolean {
  if (!a || !b || a.length !== b.length) return false
  return a.every((c, i) => {
    const d = b[i]
    return (
      d !== undefined &&
      c.number === d.number &&
      c.title === d.title &&
      c.first === d.first &&
      c.last === d.last
    )
  })
}
