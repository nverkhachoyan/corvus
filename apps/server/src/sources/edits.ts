import { isUtf8 } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { isEnoent } from './files.ts'
import { hasSkippedSegment, isProbablyBinary } from './paths.ts'

// Only module that writes inside a user's source root (agent edits and undo deletes).

export class SourceChangedError extends Error {}

function changedError(relPath: string): SourceChangedError {
  return new SourceChangedError(`${relPath} changed since it was read`)
}

function assertRelPath(relPath: string): void {
  if (relPath.length === 0) throw new Error('Path must not be empty')
  if (relPath.includes('\0')) throw new Error('Path must not contain NUL bytes')
  if (relPath.includes('\\')) throw new Error(`Path must use "/" separators: ${relPath}`)
  if (isAbsolute(relPath)) throw new Error(`Path must be relative: ${relPath}`)
  const segments = relPath.split('/')
  if (segments.includes('..') || segments.includes('.') || segments.includes('')) {
    throw new Error(`Path must not contain "", "." or ".." segments: ${relPath}`)
  }
  if (hasSkippedSegment(relPath)) throw new Error(`Path is not editable: ${relPath}`)
}

function isInside(realRoot: string, path: string): boolean {
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
  return path === realRoot || path.startsWith(prefix)
}

// Nearest existing ancestor must be a real folder inside root; an existing target must be a regular file (never follow symlinks).
async function resolveTarget(
  root: string,
  relPath: string,
): Promise<{ target: string; exists: boolean; mode: number | null }> {
  assertRelPath(relPath)
  const realRoot = await realpath(root)
  const target = resolve(realRoot, relPath)
  if (!isInside(realRoot, target) || target === realRoot) {
    throw new Error(`Path resolves outside source root: ${relPath}`)
  }

  let ancestor = dirname(target)
  for (;;) {
    try {
      const real = await realpath(ancestor)
      if (!isInside(realRoot, real)) {
        throw new Error(`Path resolves outside source root: ${relPath}`)
      }
      // A symlinked folder would put the file under another path, past `.git` and ignore checks.
      if (real !== ancestor) throw new Error(`Refusing to write through a symlink: ${relPath}`)
      const info = await lstat(real)
      if (!info.isDirectory())
        throw new Error(`Not a folder: ${ancestor.slice(realRoot.length + 1)}`)
      break
    } catch (err) {
      if (!isEnoent(err)) throw err
      ancestor = dirname(ancestor)
    }
  }

  try {
    const info = await lstat(target)
    if (info.isSymbolicLink()) throw new Error(`Refusing to write through a symlink: ${relPath}`)
    if (!info.isFile()) throw new Error(`Path is not a regular file: ${relPath}`)
    return { target, exists: true, mode: info.mode & 0o7777 }
  } catch (err) {
    if (!isEnoent(err)) throw err
    return { target, exists: false, mode: null }
  }
}

// Atomic temp-file + rename in target dir; preserves existing file mode. `expected` is the text the
// change was based on (null: the file must not exist), so a save made since then is never overwritten.
export async function writeInside(
  root: string,
  relPath: string,
  text: string,
  maxFileBytes: number,
  expected: string | null,
): Promise<void> {
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.byteLength > maxFileBytes) {
    throw new Error(`Content exceeds maxFileBytes (${bytes.byteLength} > ${maxFileBytes})`)
  }
  if (isProbablyBinary(bytes)) throw new Error('Refusing to write binary content (NUL bytes)')

  const { target, exists, mode } = await resolveTarget(root, relPath)
  const current = exists ? await readFile(target) : null
  // Text is read as UTF-8, so rewriting another encoding would turn its accented bytes into U+FFFD.
  if (current && !isUtf8(current)) {
    throw new Error(
      `${relPath} isn't UTF-8 text (it may be Latin-1 or Windows-1252), so Corvus won't edit it: ` +
        'saving it would replace its accented characters. Convert it to UTF-8 first ' +
        '(for example with iconv -f windows-1252 -t utf-8), then edit it.',
    )
  }
  if ((current?.toString('utf8') ?? null) !== expected) throw changedError(relPath)
  const dir = dirname(target)
  await mkdir(dir, { recursive: true })
  const temp = join(dir, `.corvus-${randomBytes(6).toString('hex')}.tmp`)
  try {
    await writeFile(temp, bytes, { flag: 'wx' })
    if (mode !== null) await chmod(temp, mode)
    await rename(temp, target)
  } catch (err) {
    await unlink(temp).catch(() => {})
    throw err
  }
}

export async function removeInside(root: string, relPath: string, expected: string): Promise<void> {
  const { target, exists } = await resolveTarget(root, relPath)
  if (!exists) return
  if ((await readFile(target, 'utf8')) !== expected) throw changedError(relPath)
  await unlink(target)
  const realRoot = await realpath(root)
  let dir = dirname(target)
  while (dir !== realRoot && isInside(realRoot, dir)) {
    try {
      await rmdir(dir)
    } catch {
      return
    }
    dir = dirname(dir)
  }
}
