import type { DatabaseSync } from 'node:sqlite'
import { readBook } from '../books.ts'
import { listSources } from '../registry.ts'
import type { Changes, Source } from '../sources/index.ts'
import { roleFor } from '../sources/index.ts'

export type DigestOptions = {
  /** Per-source HEAD seen at the end of the previous thread; commits after it are "new". */
  lastSeen?: Record<string, string>
  maxCommits?: number
  maxUncommitted?: number
  /** How many recently changed progress files to excerpt, and how many tail lines of each. */
  progressFiles?: number
  progressTailLines?: number
  /** Defaults to the current time; injectable for tests. */
  now?: Date
}

export type Digest = {
  text: string
  /** Current HEAD per git source, to store as the thread's next `lastSeen`. */
  heads: Record<string, string>
}

const HISTORY_SCAN = 50

/**
 * A short, model-free summary of what changed in each source, for the start of a chat:
 * new commits, uncommitted files, and the tail of the most recently touched progress files.
 */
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

  for (const record of listSources(db, notebookId)) {
    const source = await loadSource(record.id)
    if (!source.changesSince) {
      sections.push(
        source.kind === 'file'
          ? `## ${source.id} (uploaded file)\nA copy uploaded by the learner; it doesn't change. Search or read it.`
          : source.kind === 'book'
            ? await bookDigest(source)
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

  const today = localDate(opts.now ?? new Date())
  const text =
    sections.length === 0
      ? `Today is ${today}. No sources are registered yet.`
      : `# Workspace digest\n\nToday is ${today}.\n\n${sections.join('\n\n')}`
  return { text, heads }
}

function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const weekday = date.toLocaleDateString('en-US', { weekday: 'long' })
  return `${weekday} ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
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

/** Progress-role files, most recently touched first: uncommitted edits, then commit order. */
function recentProgressPaths(source: Source, history: Changes, count: number): string[] {
  const ordered: string[] = []
  const add = (path: string) => {
    if (!ordered.includes(path) && roleFor(source.config, path) === 'progress') ordered.push(path)
  }
  for (const u of history.uncommitted) add(u.path)
  for (const c of history.commits) for (const f of c.files) add(f.path)
  return ordered.slice(0, count)
}

/** What was most recently added to a progress file, or its tail when that isn't available. */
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

/** A book's digest section: its title and chapters, from its book.yaml (ADR-0013). */
async function bookDigest(source: Source): Promise<string> {
  try {
    const book = await readBook(source)
    const chapters = book.chapters
      .map((c) => `- ${c.id}: ${c.title} (${c.sections.length} sections, ${c.id}/NN-<slug>.md)`)
      .join('\n')
    return `## ${source.id} (book)\n${book.title}, ${book.author}: the book itself, split into sections (reference role). Its book.yaml lists the chapters and sections.\n${chapters}`
  } catch {
    return `## ${source.id} (book)\nA book Corvus keeps; its book.yaml lists the chapters.`
  }
}
