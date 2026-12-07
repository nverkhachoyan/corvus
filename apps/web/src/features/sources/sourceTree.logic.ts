import type { SourceDto } from '@corvus/shared/sources'
import { formatBytes } from './uploadSources.logic.ts'

/** One letter per uncommitted file, as editors show them. */
export type ChangeLetter = 'M' | 'A' | 'D' | 'R' | 'U'

const CHANGE_WORDS: Record<ChangeLetter, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  U: 'untracked',
}

export function changeWord(letter: ChangeLetter): string {
  return CHANGE_WORDS[letter]
}

/** Maps a two-letter porcelain status (` M`, `??`, `A `, `RM`…) to one letter. */
export function changeLetter(status: string): ChangeLetter {
  if (status === '??') return 'U'
  if (status.includes('D')) return 'D'
  if (status.includes('R')) return 'R'
  if (status.includes('A')) return 'A'
  return 'M'
}

export type ChangeMarks = {
  /** The letter for a file, or null when it is unchanged. */
  file: (path: string) => ChangeLetter | null
  /** Whether a folder contains (or is) a change. */
  dir: (path: string) => boolean
}

const NO_MARKS: ChangeMarks = { file: () => null, dir: () => false }

/**
 * Turns a source's uncommitted paths into lookups for the tree. An untracked folder arrives
 * as one `dir/` entry: everything under it reads as untracked.
 */
export function changeMarks(changes: readonly { path: string; status: string }[]): ChangeMarks {
  if (changes.length === 0) return NO_MARKS
  const files = new Map<string, ChangeLetter>()
  const dirs = new Set<string>()
  const untrackedDirs: string[] = []

  for (const change of changes) {
    const isDir = change.path.endsWith('/')
    const path = isDir ? change.path.slice(0, -1) : change.path
    if (isDir) {
      untrackedDirs.push(`${path}/`)
      dirs.add(path)
    } else {
      files.set(path, changeLetter(change.status))
    }
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }

  const underUntracked = (path: string) => untrackedDirs.some((dir) => path.startsWith(dir))

  return {
    file: (path) => files.get(path) ?? (underUntracked(path) ? 'U' : null),
    dir: (path) => dirs.has(path) || underUntracked(`${path}/`),
  }
}

/**
 * What a source row shows beside its id, which differs per kind, in whole pieces: `main` and
 * `40a0210` for git, the size for an uploaded file, the file count for a folder. The rail drops
 * pieces that don't fit rather than cutting one short.
 */
export function sourceDetailParts(source: SourceDto): string[] {
  if (source.kind === 'git') {
    if (!source.git) return ['git']
    const branch = source.git.branch ?? 'detached'
    const head = source.git.head?.slice(0, 7)
    return head ? [branch, head] : [branch]
  }
  if (source.kind === 'file') return [source.file ? formatBytes(source.file.bytes) : 'uploaded']
  if (source.kind === 'book') {
    const chapters = source.book?.chapters.length ?? 0
    return [chapters === 1 ? '1 chapter' : `${chapters} chapters`]
  }
  return [source.files === 1 ? '1 file' : `${source.files} files`]
}

/** The secondary text as one string, e.g. `main 40a0210`. */
export function sourceDetail(source: SourceDto): string {
  return sourceDetailParts(source).join(' ')
}

/** The ref an uploaded file opens at, or null for other kinds (and a copy gone missing). */
export function fileSourceRef(source: SourceDto): string | null {
  return source.kind === 'file' && source.file ? `${source.id}:${source.file.path}` : null
}

/** Spoken kind, so a screen reader hears what the icon shows. */
export function sourceKindLabel(source: SourceDto): string {
  if (source.kind === 'git') return 'Git repository'
  if (source.kind === 'book') return 'Book'
  return source.kind === 'file' ? 'Uploaded file' : 'Folder'
}

/** The rail's groups, in order: plain folders and uploaded files share the last one. */
export type SourceGroup = 'git' | 'book' | 'plain'

const GROUP_ORDER: Record<SourceGroup, number> = { git: 0, book: 1, plain: 2 }

export function sourceGroup(source: SourceDto): SourceGroup {
  return source.kind === 'git' || source.kind === 'book' ? source.kind : 'plain'
}

/** The name a source shows in the rail: a book's title, otherwise its id. */
export function sourceDisplayName(source: SourceDto): string {
  return source.kind === 'book' ? (source.book?.title ?? source.id) : source.id
}

/**
 * The rail's order: git repositories, then books, then plain folders and uploaded files
 * together; by name within each group.
 */
export function sortSources(sources: readonly SourceDto[]): SourceDto[] {
  return [...sources].sort(
    (a, b) =>
      GROUP_ORDER[sourceGroup(a)] - GROUP_ORDER[sourceGroup(b)] ||
      sourceDisplayName(a).localeCompare(sourceDisplayName(b), undefined, {
        sensitivity: 'base',
        numeric: true,
      }),
  )
}

/** Key for an expanded node: `id:` for a source's root, `id:dir/path` for a folder. */
export function nodeKey(sourceId: string, dirPath: string): string {
  return `${sourceId}:${dirPath}`
}

/** Reads the stored list of expanded nodes; anything malformed counts as none. */
export function parseExpanded(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

/** Flips one node; collapsing a folder also forgets the folders inside it. */
export function toggleExpanded(expanded: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(expanded)
  if (next.has(key)) {
    const prefix = key.endsWith(':') ? key : `${key}/`
    for (const item of expanded) {
      if (item === key || item.startsWith(prefix)) next.delete(item)
    }
  } else {
    next.add(key)
  }
  return next
}
