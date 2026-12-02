import {
  chapterProblems,
  type IngestChapter,
  type IngestJobDto,
  type IngestProgress,
  sameChapters,
} from '@corvus/shared/ingest'

/** A chapter row as typed: the page fields stay text until the list is checked. */
export type ChapterRow = { key: string; number: string; title: string; first: string; last: string }

let nextKey = 0
function key(): string {
  nextKey += 1
  return `chapter-${nextKey}`
}

export function rowsFromChapters(chapters: readonly IngestChapter[]): ChapterRow[] {
  return chapters.map((c) => ({
    key: key(),
    number: c.number,
    title: c.title,
    first: String(c.first),
    last: String(c.last),
  }))
}

function page(value: string): number {
  return /^\s*\d+\s*$/.test(value) ? Number(value) : Number.NaN
}

/** The rows as the chapter list the server takes; a page that isn't a number stays NaN. */
export function chaptersFromRows(rows: readonly ChapterRow[]): IngestChapter[] {
  return rows.map((r) => ({
    number: r.number.trim(),
    title: r.title.trim(),
    first: page(r.first),
    last: page(r.last),
  }))
}

/** What stops the rows from being extracted, one line each. */
export function rowProblems(rows: readonly ChapterRow[], pageCount: number): string[] {
  return chapterProblems(chaptersFromRows(rows), pageCount)
}

/** A page number typed in a field, when it is one of the PDF's pages. */
export function pageOf(value: string, pageCount: number): number | null {
  const n = page(value)
  return Number.isInteger(n) && n >= 1 && n <= pageCount ? n : null
}

/** A new chapter after the last one: the next number, from the page after it to the end. */
export function addRow(rows: readonly ChapterRow[], pageCount: number): ChapterRow[] {
  const chapters = chaptersFromRows(rows)
  const numbers = chapters.map((c) => Number(c.number)).filter(Number.isInteger)
  const number = String(Math.min(99, (numbers.length ? Math.max(...numbers) : 0) + 1)).padStart(
    2,
    '0',
  )
  const lasts = chapters.map((c) => c.last).filter(Number.isInteger)
  const first = Math.min(pageCount, (lasts.length ? Math.max(...lasts) : 0) + 1)
  return [...rows, { key: key(), number, title: '', first: String(first), last: String(pageCount) }]
}

export function removeRow(rows: readonly ChapterRow[], rowKey: string): ChapterRow[] {
  return rows.filter((r) => r.key !== rowKey)
}

export function updateRow(
  rows: readonly ChapterRow[],
  rowKey: string,
  patch: Partial<Omit<ChapterRow, 'key'>>,
): ChapterRow[] {
  return rows.map((r) => (r.key === rowKey ? { ...r, ...patch } : r))
}

/**
 * Where the page is, given the job and the rows as edited: still to extract, extracting,
 * extracted as the rows say (ready to add), extracted but the rows changed since, or failed.
 */
export type JobStage = 'review' | 'extracting' | 'extracted' | 'changed' | 'failed'

export function jobStage(job: IngestJobDto, rows: readonly ChapterRow[]): JobStage {
  if (job.status === 'extracting') return 'extracting'
  if (job.status === 'failed') return 'failed'
  if (job.status === 'extracted' && job.extracted) {
    return sameChapters(chaptersFromRows(rows), job.extracted) ? 'extracted' : 'changed'
  }
  return 'review'
}

/** One plain line for a running job. */
export function progressLabel(p: IngestProgress | null): string {
  if (!p || p.total === 0) return p?.phase === 'agent' ? 'Agent pass: starting' : 'Starting'
  if (p.phase === 'pages' && p.done === 0) return 'Starting'
  if (p.phase === 'pages') return `Reading page ${p.done} of ${p.total}`
  if (p.phase === 'chapters') return `Writing chapter ${p.done} of ${p.total}`
  return `Agent pass: page ${p.done} of ${p.total}`
}

/** How far a running job is, 0 to 1; reading pages is most of the work. */
export function progressFraction(p: IngestProgress | null): number {
  if (!p || p.total === 0) return 0
  const part = p.done / p.total
  if (p.phase === 'pages') return part * 0.9
  if (p.phase === 'chapters') return 0.9 + part * 0.1
  return part
}

/** The extraction in a line: chapters, blocks, figures and what is left to check. */
export function summaryLine(job: IngestJobDto): string {
  const s = job.summary
  if (!s) return ''
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  const blocks = s.chapters.reduce((t, c) => t + c.blocks, 0)
  const figures = s.chapters.reduce((t, c) => t + c.figures, 0)
  const parts = [n(s.chapters.length, 'chapter', 'chapters'), n(blocks, 'block', 'blocks')]
  if (figures > 0) parts.push(n(figures, 'figure', 'figures'))
  parts.push(s.flags === 0 ? 'nothing to check' : `${s.flags} to check`)
  return `${parts.join(' · ')} (${Math.round(s.seconds)} s)`
}

/** A title from a PDF's file name: `the-metamorphosis.pdf` → `The Metamorphosis`. */
export function titleFromFile(file: string): string {
  return file
    .replace(/\.pdf$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /(^|\s)(\p{Ll})/gu,
      (_m, space: string, letter: string) => space + letter.toUpperCase(),
    )
}

/** A source id from a title, made unique against the ids taken. */
export function bookIdFrom(title: string, taken: readonly string[]): string {
  const base =
    title
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/, '') || 'book'
  let id = base
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`
  return id
}

/** How long ago a job last changed, in words. */
export function ageLabel(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / 60_000)
  if (!(minutes >= 1)) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** A job's state in a few words, for the list of unfinished jobs. */
export function statusLabel(job: IngestJobDto): string {
  switch (job.status) {
    case 'ready':
      return 'Chapters to review'
    case 'extracting':
      return progressLabel(job.progress)
    case 'extracted':
      return job.target ? 'Ready to replace the chapter' : 'Ready to add'
    case 'failed':
      return job.error === 'Cancelled' ? 'Cancelled' : 'Failed'
  }
}
