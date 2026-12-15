import type { DatabaseSync } from 'node:sqlite'
import { bookProgress } from '../books/annotations.ts'
import { type LearnerZone, weekdayDateIn } from '../learner-time.ts'
import { listSources } from '../registry.ts'
import { roleFor } from '../sources/paths.ts'
import type { Changes, Source } from '../sources/types.ts'
import { studyRhythmDigest } from '../study-activity.ts'
import { reviewDigest } from './review-history.ts'
import { bookDigest } from './study.ts'
import { studyLogDigest } from './study-log.ts'

export type DigestOptions = {
  lastSeen?: Record<string, string>
  maxCommits?: number
  maxUncommitted?: number
  progressFiles?: number
  progressTailLines?: number
  now?: Date
  /** The learner's time zone; this machine's when left out. */
  timeZone?: LearnerZone
}

export type Digest = {
  text: string
  heads: Record<string, string>
}

const HISTORY_SCAN = 50

export async function buildDigest(
  db: DatabaseSync,
  notebookId: string,
  loadSource: (id: string) => Promise<Source>,
  opts: DigestOptions = {},
): Promise<Digest> {
  const maxCommits = opts.maxCommits ?? 10
  const maxUncommitted = opts.maxUncommitted ?? 20
  const progressFiles = opts.progressFiles ?? 2
  const tailLines = opts.progressTailLines ?? 30

  const sections: string[] = []
  const heads: Record<string, string> = {}
  const readChapters: string[] = []

  for (const record of listSources(db, notebookId)) {
    const source = await loadSource(record.id)
    if (!source.changesSince) {
      const lastChapter = source.kind === 'book' ? bookProgress(db, source.id)[0]?.chapter : null
      if (lastChapter) readChapters.push(lastChapter)
      sections.push(
        source.kind === 'file'
          ? `## ${source.id} (uploaded file)\nA copy uploaded by the learner; it doesn't change. Search or read it.`
          : source.kind === 'book'
            ? await bookDigest(db, notebookId, source, opts.now, opts.timeZone ?? null)
            : `## ${source.id} (folder)\nNo history; use search or list to explore it.`,
      )
      continue
    }

    const since = opts.lastSeen?.[source.id]
    const recent = await source.changesSince({ sinceSha: since, limit: maxCommits })
    if (recent.head) heads[source.id] = recent.head
    const history = await source.changesSince({ limit: HISTORY_SCAN })

    const lines = [`## ${source.id} (git, HEAD ${recent.head?.slice(0, 7) ?? 'none'})`]
    lines.push(...describeCommits(recent, since, maxCommits))
    lines.push(...describeUncommitted(recent, maxUncommitted))

    for (const path of recentProgressPaths(source, history, progressFiles)) {
      lines.push('', ...(await latestExcerpt(source, path, tailLines)))
    }
    sections.push(lines.join('\n'))
  }

  const studyLog = studyLogDigest(db, notebookId, readChapters)
  if (studyLog) sections.push(studyLog)
  const review = reviewDigest(db, notebookId, opts.now)
  if (review) sections.push(review)
  const rhythm = studyRhythmDigest(db, notebookId, opts.now ?? new Date(), opts.timeZone ?? null)
  if (rhythm) sections.push(rhythm)

  const today = weekdayDateIn(opts.now ?? new Date(), opts.timeZone ?? null)
  const text =
    sections.length === 0
      ? `Today is ${today}. No sources are registered yet.`
      : `# Workspace digest\n\nToday is ${today}.\n\n${sections.join('\n\n')}`
  return { text, heads }
}

function describeCommits(changes: Changes, since: string | undefined, max: number): string[] {
  if (changes.commits.length === 0) {
    return [since ? 'No new commits since the last chat.' : 'No commits yet.']
  }
  const label = since && !changes.truncated ? 'Commits since the last chat' : 'Recent commits'
  const out = [`${label}:`]
  for (const c of changes.commits) {
    const files = c.files.map((f) => f.path)
    const shown = files.slice(0, 4).join(', ')
    const more = files.length > 4 ? ` +${files.length - 4} more` : ''
    out.push(`- ${c.sha.slice(0, 7)} ${c.date.slice(0, 10)} ${c.subject} (${shown}${more})`)
  }
  if (changes.truncated && changes.commits.length >= max) {
    out.push('- (older commits not shown; use recent_changes for more)')
  }
  return out
}

function describeUncommitted(changes: Changes, max: number): string[] {
  if (changes.uncommitted.length === 0) return ['Working tree is clean.']
  const out = ['Uncommitted changes:']
  for (const u of changes.uncommitted.slice(0, max)) out.push(`- ${u.status.trim()} ${u.path}`)
  if (changes.uncommitted.length > max) {
    out.push(`- (+${changes.uncommitted.length - max} more)`)
  }
  return out
}

function recentProgressPaths(source: Source, history: Changes, count: number): string[] {
  const ordered: string[] = []
  const add = (path: string) => {
    if (!ordered.includes(path) && roleFor(source.config, path) === 'progress') ordered.push(path)
  }
  for (const u of history.uncommitted) add(u.path)
  for (const c of history.commits) for (const f of c.files) add(f.path)
  return ordered.slice(0, count)
}

async function latestExcerpt(source: Source, path: string, max: number): Promise<string[]> {
  const added = source.latestAdditions ? await source.latestAdditions(path).catch(() => []) : []
  if (added.some((line) => line.trim() !== '')) {
    const shown = added.slice(0, max)
    const more = added.length > max ? [`(+${added.length - max} more added lines)`] : []
    return [`### Latest additions to ${source.id}:${path}`, ...shown, ...more]
  }
  return [`### Latest in ${source.id}:${path} (last ${max} lines)`, await tail(source, path, max)]
}

async function tail(source: Source, path: string, count: number): Promise<string> {
  try {
    const text = await source.read(path)
    const lines = text.replace(/\n$/, '').split('\n')
    return lines.slice(-count).join('\n')
  } catch (err) {
    return `(could not read: ${err instanceof Error ? err.message : String(err)})`
  }
}
