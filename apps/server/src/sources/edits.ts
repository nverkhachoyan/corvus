import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { isEnoent } from './files.ts'
import { hasSkippedSegment, isProbablyBinary } from './paths.ts'

/**
 * The only code that writes inside a user's source root: the agent's edits to a git or folder
 * source. It writes text files and deletes them (to undo a file it created), nothing else.
 */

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

/**
 * Where `relPath` lands under `root`, checked: the nearest folder that exists must resolve
 * inside the root, and an existing target must be a regular file (not a symlink), so a write
 * can't follow a link out of the source. Returns the target and the folders still to create.
 */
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

/**
 * Writes `text` to `relPath` under `root`, creating the file and its folders, atomically
 * (a temporary file in the same folder, then a rename). An existing file keeps its mode.
 */
export async function writeInside(
  root: string,
  relPath: string,
  text: string,
  maxFileBytes: number,
): Promise<void> {
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.byteLength > maxFileBytes) {
    throw new Error(`Content exceeds maxFileBytes (${bytes.byteLength} > ${maxFileBytes})`)
  }
  if (isProbablyBinary(bytes)) throw new Error('Refusing to write binary content (NUL bytes)')

  const { target, mode } = await resolveTarget(root, relPath)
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

/** Deletes the file at `relPath`, then any folders it leaves empty, up to the root. */
export async function removeInside(root: string, relPath: string): Promise<void> {
  const { target, exists } = await resolveTarget(root, relPath)
  if (!exists) return
  await unlink(target)
  const realRoot = await realpath(root)
  let dir = dirname(target)
  while (dir !== realRoot && isInside(realRoot, dir)) {
    try {
      await rmdir(dir)
    } catch {
      return // not empty (or gone): stop
    }
    dir = dirname(dir)
  }
}
