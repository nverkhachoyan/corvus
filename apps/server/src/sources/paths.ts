import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, matchesGlob, resolve, sep } from 'node:path'
import type { Role, SourceConfig } from './types.ts'

const BINARY_SAMPLE_BYTES = 8000

const SKIPPED_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules'])

// Code points HFS+ ignores in names, as git's is_hfs_dotgit does.
const HFS_IGNORABLE = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g

/**
 * Whether a path segment names the `.git` folder on some filesystem: macOS and Windows
 * ignore case, HFS+ ignores some invisible code points, and NTFS drops trailing dots and
 * spaces, reads `name:stream` as `name` and knows `.git` by its short name `git~1`.
 */
export function isGitDirName(segment: string): boolean {
  const folded = segment.replace(HFS_IGNORABLE, '').toLowerCase()
  const name = (folded.split(':')[0] ?? '').replace(/[. ]+$/, '')
  return name === '.git' || name === 'git~1'
}

export function isSkippedDirName(name: string): boolean {
  return SKIPPED_DIRS.has(name) || isGitDirName(name)
}

// The temp file an agent edit writes before renaming it into place; a crash can leave one behind.
const EDIT_TEMP_FILE = /^\.corvus-[0-9a-f]{12}\.tmp$/

export function editTempName(): string {
  return `.corvus-${randomBytes(6).toString('hex')}.tmp`
}

export function isEditTempName(name: string): boolean {
  return EDIT_TEMP_FILE.test(name)
}

export function hasSkippedSegment(relPath: string): boolean {
  const segments = relPath.split('/')
  return segments.some(isSkippedDirName) || isEditTempName(segments.at(-1) ?? '')
}

// Opening and closing any of these drops this process's SQLite (fcntl) locks on the
// database, so sources must never open them, nor anything in a directory holding one.
const DATABASE_FILE = /^corvus\.db(?:-wal|-shm|-journal)?$/
export const DATABASE_FILE_NAMES = [
  'corvus.db',
  'corvus.db-wal',
  'corvus.db-shm',
  'corvus.db-journal',
]
export const DATA_DIR_MARKER = 'corvus.db'

export function isDatabaseFileName(name: string): boolean {
  return DATABASE_FILE.test(name)
}

export function isDataDirSync(dirPath: string): boolean {
  return existsSync(join(dirPath, DATA_DIR_MARKER))
}

async function isDataDir(dirPath: string): Promise<boolean> {
  try {
    await lstat(join(dirPath, DATA_DIR_MARKER))
    return true
  } catch {
    return false
  }
}

/** Whether `relPath` is a database file or sits in a Corvus data dir at or below `root`. */
export async function isInDataDir(
  root: string,
  relPath: string,
  dirCache: Map<string, boolean> = new Map(),
): Promise<boolean> {
  const segments = relPath.split('/')
  if (isDatabaseFileName(segments.at(-1) ?? '')) return true
  for (let depth = 0; depth < segments.length; depth++) {
    const dir = segments.slice(0, depth).join('/')
    let found = dirCache.get(dir)
    if (found === undefined) {
      found = await isDataDir(join(root, dir))
      dirCache.set(dir, found)
    }
    if (found) return true
  }
  return false
}

/** The data dir that `path` is or sits inside, if any. Checks every ancestor up to `/`. */
export function enclosingDataDir(path: string): string | null {
  let dir = resolve(path)
  for (;;) {
    if (isDataDirSync(dir)) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

// Uses ENOENT so callers treat excluded/ignored paths as missing without revealing existence.
export function notListedError(relPath: string): Error {
  return Object.assign(new Error(`Not part of this source: ${relPath}`), { code: 'ENOENT' })
}

// Every path check (globs, `.git`, gitignore, data dirs) reads the path as given, so a path is
// served only under the one name list() would give it: canonical, and never through a symlink.
export async function resolveInside(root: string, relPath: string): Promise<string> {
  if (root.includes('\0')) {
    throw new Error('Root path must not contain NUL bytes')
  }
  if (relPath.length === 0) {
    throw new Error('Path must not be empty')
  }
  if (relPath.includes('\0')) {
    throw new Error('Path must not contain NUL bytes')
  }
  if (isAbsolute(relPath)) {
    throw new Error(`Path must be relative: ${relPath}`)
  }
  const segments = relPath.split('/')
  if (segments.includes('..')) {
    throw new Error(`Path must not contain ".." segments: ${relPath}`)
  }
  if (relPath !== '.' && (segments.includes('.') || segments.includes(''))) {
    const plain = segments.filter((s) => s !== '.' && s !== '').join('/')
    throw new Error(
      `Path must not contain empty or "." segments: ${relPath}` +
        (plain ? ` (write it as ${plain})` : ''),
    )
  }

  const realRoot = await realpath(root)
  const candidate = resolve(realRoot, relPath)
  const realTarget = await realpath(candidate)

  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
  if (!realTarget.startsWith(prefix)) {
    throw new Error(`Path resolves outside source root: ${relPath}`)
  }
  // Also differs where a path's case or Unicode form isn't the stored one (macOS, Windows).
  if (realTarget !== candidate) throw notListedError(relPath)

  return realTarget
}

export function isIncluded(config: SourceConfig, relPath: string): boolean {
  if (config.include && config.include.length > 0) {
    const matchedInclude = config.include.some((glob) => matchesGlob(relPath, glob))
    if (!matchedInclude) {
      return false
    }
  }
  if (config.ignore && config.ignore.length > 0) {
    const matchedIgnore = config.ignore.some((glob) => matchesGlob(relPath, glob))
    if (matchedIgnore) {
      return false
    }
  }
  return true
}

export function roleFor(config: SourceConfig, relPath: string): Role {
  if (config.roles) {
    for (const rule of config.roles) {
      if (matchesGlob(relPath, rule.glob)) {
        return rule.role
      }
    }
  }
  return 'work'
}

export function isProbablyBinary(buf: Uint8Array): boolean {
  const limit = Math.min(buf.length, BINARY_SAMPLE_BYTES)
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) {
      return true
    }
  }
  return false
}
