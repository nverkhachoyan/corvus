/**
 * The notebook home (M20): "pick up where you left off" rows and suggested prompts, derived from
 * reading progress, tagged passages, git changes and review history. Each row opens something in
 * one tap; rows with nothing to show are left out.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { BookDto } from '@corvus/shared/books'
import type { NotebookHomeDto, PickUpRowDto } from '@corvus/shared/notebooks'
import { bookProgress } from '../annotations.ts'
import { readBook } from '../books.ts'
import { listSources, loadSource } from '../registry.ts'
import { listStudyLog } from '../study-log.ts'

export const MAX_ROWS = 4
const MAX_SUGGESTIONS = 4
const MAX_REPO_ROWS = 2
const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
/** A quiz or deck last taken longer ago than this is due again. */
export const REVIEW_AFTER_MS = 3 * DAY_MS
const COMMIT_SCAN = 50
/** The tags that ask for a second look, in the order they win a tie. */
export const PICK_UP_TAGS = ['confused', 'question', 'revisit'] as const

type Row<K extends PickUpRowDto['kind']> = Extract<PickUpRowDto, { kind: K }>
type Picked<K extends PickUpRowDto['kind']> = { row: Row<K>; suggestion: string | null }

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "4d ago", "3w ago": how long ago, in whole days or weeks. */
export function agoLabel(iso: string, nowMs: number): string {
  const days = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / DAY_MS))
  if (days === 0) return 'today'
  if (days < 14) return `${days}d ago`
  if (days < 60) return `${Math.floor(days / 7)}w ago`
  return `${Math.floor(days / 30)}mo ago`
}

/** "Ch. 6" from a chapter id like ch06; the id itself when it isn't numbered. */
export function chapterLabel(chapterId: string): string {
  const n = /^ch(\d+)$/.exec(chapterId)?.[1]
  return n ? `Ch. ${Number(n)}` : chapterId
}

/** Where the learner last read in any book of the notebook. */
export async function continueRow(
  db: DatabaseSync,
  notebookId: string,
): Promise<Picked<'continue'> | null> {
  const latest = db
    .prepare(
      `SELECT book_id FROM reading_progress WHERE notebook_id = ?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(notebookId)
  if (!latest || typeof latest.book_id !== 'string') return null
  const bookId = latest.book_id
  let book: BookDto
  try {
    book = await readBook(await loadSource(db, bookId))
  } catch {
    return null
  }
  const progress = bookProgress(db, bookId)[0]
  if (!progress) return null
  const chapter = book.chapters.find((c) => c.id === progress.chapter)
  if (!chapter) return null
  const index = chapter.sections.findIndex((s) => s.file === progress.lastFile)
  const section = index >= 0 ? chapter.sections[index] : undefined
  const total = chapter.sections.length
  const opened = progress.opened.filter((f) => chapter.sections.some((s) => s.file === f)).length
  const place = section ? `§${index + 1} ${section.title}` : chapter.title
  return {
    row: {
      kind: 'continue',
      label: `Continue: ${chapterLabel(chapter.id)} ${place}`,
      detail: `${book.title} · ${opened} of ${plural(total, 'section')} opened`,
      bookId,
      chapter: chapter.id,
      section: section?.slug ?? null,
      block: section ? progress.block : null,
      progress: total > 0 ? Math.min(1, opened / total) : 0,
    },
    suggestion: section ? `Quiz me on §${index + 1} ${section.title}` : null,
  }
}

/** The passages tagged confused, question or revisit, as one row for the most used tag. */
export async function taggedRow(
  db: DatabaseSync,
  notebookId: string,
): Promise<Picked<'tagged'> | null> {
  const rows = db
    .prepare(
      `SELECT value AS tag, source_id, COUNT(*) AS n
       FROM annotations, json_each(annotations.tags_json)
       WHERE notebook_id = ? AND value IN (${PICK_UP_TAGS.map(() => '?').join(', ')})
       GROUP BY value, source_id`,
    )
    .all(notebookId, ...PICK_UP_TAGS)
  if (rows.length === 0) return null
  const byTag = new Map<string, { count: number; books: Map<string, number> }>()
  for (const r of rows) {
    const tag = String(r.tag)
    const entry = byTag.get(tag) ?? { count: 0, books: new Map<string, number>() }
    entry.count += Number(r.n)
    entry.books.set(String(r.source_id), Number(r.n))
    byTag.set(tag, entry)
  }
  const rank = (tag: string) => PICK_UP_TAGS.findIndex((t) => t === tag)
  const [tag, top] = [...byTag.entries()].sort(
    (a, b) => b[1].count - a[1].count || rank(a[0]) - rank(b[0]),
  )[0] ?? ['', null]
  if (!top) return null
  const [bookId] =
    [...top.books.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? []
  if (!bookId) return null
  let title: string | null = null
  try {
    title = (await readBook(await loadSource(db, bookId))).title
  } catch {
    title = null
  }
  return {
    row: {
      kind: 'tagged',
      label: `${plural(top.count, 'passage')} tagged #${tag}`,
      detail: top.books.size > 1 ? `Most in ${title ?? bookId}` : title,
      tag,
      count: top.count,
      bookId,
    },
    suggestion: `Explain my #${tag} passages`,
  }
}

/** Open misconceptions and exercises in progress, as one row that opens the Study log. */
export function studyLogRow(db: DatabaseSync, notebookId: string): Picked<'studyLog'> | null {
  const open = listStudyLog(db, notebookId, { kind: 'misconception', status: 'open' })
  const exercises = listStudyLog(db, notebookId, { kind: 'exercise', status: 'in_progress' })
  if (open.length === 0 && exercises.length === 0) return null
  const parts = [
    open.length > 0 ? plural(open.length, 'open misconception') : null,
    exercises.length > 0 ? `${plural(exercises.length, 'exercise')} in progress` : null,
  ].filter((p): p is string => p !== null)
  const latest = open[0] ?? exercises[0]
  return {
    row: {
      kind: 'studyLog',
      label: parts.join(' · '),
      detail: latest ? `Latest: ${latest.title}` : null,
      misconceptions: open.length,
      exercises: exercises.length,
    },
    suggestion: open.length > 0 ? 'Review my open misconceptions' : 'Where am I with my exercises?',
  }
}

/** Git sources with uncommitted work or commits in the last week. */
export async function repoRows(
  db: DatabaseSync,
  notebookId: string,
  nowMs: number,
): Promise<Picked<'repo'>[]> {
  const out: (Picked<'repo'> & { at: number })[] = []
  for (const record of listSources(db, notebookId)) {
    if (record.kind !== 'git') continue
    try {
      const source = await loadSource(db, record.id)
      if (!source.changesSince) continue
      const changes = await source.changesSince({ limit: COMMIT_SCAN })
      const recent = changes.commits.filter((c) => nowMs - Date.parse(c.date) <= WEEK_MS)
      const uncommitted = changes.uncommitted.length
      if (uncommitted === 0 && recent.length === 0) continue
      const parts = [
        uncommitted > 0 ? `${uncommitted} uncommitted` : null,
        recent.length > 0 ? `${plural(recent.length, 'commit')} this week` : null,
      ].filter((p): p is string => p !== null)
      const latest = recent[0]
      out.push({
        at: uncommitted > 0 ? nowMs : latest ? Date.parse(latest.date) : 0,
        row: {
          kind: 'repo',
          label: `${record.id}: ${parts.join(' · ')}`,
          detail: latest ? `Last commit: ${latest.subject}` : null,
          sourceId: record.id,
          uncommitted,
          commitsThisWeek: recent.length,
        },
        suggestion: `Walk me through my changes in ${record.id}`,
      })
    } catch {
      // A repo that can't be read just has no row.
    }
  }
  return out.sort((a, b) => b.at - a.at).map(({ row, suggestion }) => ({ row, suggestion }))
}

type ReviewCandidate = {
  id: string
  kind: string
  title: string
  createdAt: string
  attempts: number
  lastAt: string | null
}

function reviewLabel(c: ReviewCandidate, tail: string): string {
  return `${c.kind === 'quiz' ? 'Quiz' : 'Deck'} "${c.title}" · ${tail}`
}

/** Whether any file the artifact cites changed or went since it was saved. */
async function isStale(db: DatabaseSync, artifactId: string): Promise<boolean> {
  const rows = db
    .prepare('SELECT source_id, path, version FROM provenance WHERE artifact_id = ?')
    .all(artifactId)
  for (const r of rows) {
    try {
      const source = await loadSource(db, String(r.source_id))
      if ((await source.version(String(r.path))) !== String(r.version)) return true
    } catch {
      return true
    }
  }
  return false
}

/**
 * One quiz or deck worth taking: the one taken longest ago (over 3 days), else the newest never
 * taken, else one whose sources changed since it was made.
 */
export async function reviewRow(
  db: DatabaseSync,
  notebookId: string,
  nowMs: number,
): Promise<Picked<'review'> | null> {
  const candidates: ReviewCandidate[] = db
    .prepare(
      `SELECT a.id, a.kind, a.title, a.created_at,
         (SELECT COUNT(*) FROM attempts t WHERE t.artifact_id = a.id) AS attempts,
         (SELECT MAX(t.created_at) FROM attempts t WHERE t.artifact_id = a.id) AS last_at
       FROM artifacts a WHERE a.notebook_id = ? ORDER BY a.created_at DESC, a.rowid DESC`,
    )
    .all(notebookId)
    .map((r) => ({
      id: String(r.id),
      kind: String(r.kind),
      title: String(r.title),
      createdAt: String(r.created_at),
      attempts: Number(r.attempts),
      lastAt: typeof r.last_at === 'string' ? r.last_at : null,
    }))
  const suggestion = (c: ReviewCandidate) =>
    c.kind === 'quiz' ? null : `Make me a quick quiz from "${c.title}"`

  const due = candidates
    .filter((c) => c.lastAt !== null && nowMs - Date.parse(c.lastAt) > REVIEW_AFTER_MS)
    .sort((a, b) => (a.lastAt ?? '').localeCompare(b.lastAt ?? ''))[0]
  if (due?.lastAt) {
    return {
      row: {
        kind: 'review',
        label: reviewLabel(due, `last taken ${agoLabel(due.lastAt, nowMs)}`),
        detail: null,
        artifactId: due.id,
        reason: 'due',
      },
      suggestion: suggestion(due),
    }
  }
  const fresh = candidates.find((c) => c.attempts === 0)
  if (fresh) {
    return {
      row: {
        kind: 'review',
        label: reviewLabel(fresh, fresh.kind === 'quiz' ? 'not taken yet' : 'not studied yet'),
        detail: null,
        artifactId: fresh.id,
        reason: 'new',
      },
      suggestion: null,
    }
  }
  for (const c of candidates.slice(0, 10)) {
    if (await isStale(db, c.id)) {
      return {
        row: {
          kind: 'review',
          label: reviewLabel(c, 'sources changed'),
          detail: c.lastAt ? `Last taken ${agoLabel(c.lastAt, nowMs)}` : null,
          artifactId: c.id,
          reason: 'stale',
        },
        suggestion: null,
      }
    }
  }
  return null
}

/** The notebook home's rows (at most 4, one of each kind before a second repo) and prompts. */
export async function notebookHome(
  db: DatabaseSync,
  notebookId: string,
  now: Date = new Date(),
): Promise<NotebookHomeDto> {
  const nowMs = now.getTime()
  const [reading, tagged, repos, review] = await Promise.all([
    continueRow(db, notebookId),
    taggedRow(db, notebookId),
    repoRows(db, notebookId, nowMs),
    reviewRow(db, notebookId, nowMs),
  ])
  const firstRepo = repos[0] ?? null
  const extraRepos = repos.slice(1, MAX_REPO_ROWS)
  const studyLog = studyLogRow(db, notebookId)
  const picked = [reading, tagged, studyLog, firstRepo, review, ...extraRepos]
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .slice(0, MAX_ROWS)
  // Rows show in a fixed order: reading, tags, study log, repos, review.
  const order: Record<PickUpRowDto['kind'], number> = {
    continue: 0,
    tagged: 1,
    studyLog: 2,
    repo: 3,
    review: 4,
  }
  const rows = picked.map((p) => p.row).sort((a, b) => order[a.kind] - order[b.kind])
  const suggestions = [
    ...new Set(picked.map((p) => p.suggestion).filter((s): s is string => s !== null)),
  ].slice(0, MAX_SUGGESTIONS)
  return { rows, suggestions }
}
