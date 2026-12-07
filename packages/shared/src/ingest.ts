export type IngestChapter = { number: string; title: string; first: number; last: number }

export type IngestAgentOptions = {
  provider: string
  model: string | null
  pages: 'flagged' | 'all'
}

export type IngestStatus = 'ready' | 'extracting' | 'extracted' | 'failed'

export type IngestProgress = { phase: 'pages' | 'chapters' | 'agent'; done: number; total: number }

export type IngestTarget = { book: string; chapter: string; notebookId: string | null }

export type IngestJobDto = {
  id: string
  file: string
  pdfTitle?: string | null
  pdfAuthor?: string | null
  pageCount: number
  outline: boolean
  status: IngestStatus
  chapters: IngestChapter[]
  extracted: IngestChapter[] | null
  agent: IngestAgentOptions | null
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
  error: string | null
  target: IngestTarget | null
  createdAt: string
  updatedAt: string
}

export type IngestExtractRequest = {
  chapters: IngestChapter[]
  agent: IngestAgentOptions | null
}

/** Re-extract jobs ignore these fields and replace their target chapter instead. */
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
  chapters: string[]
  flags: number
}

export const MAX_PDF_BYTES = 100 * 1024 * 1024

/** Returns validation errors for a chapter list; gaps between chapters are allowed. */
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
