/**
 * Books Corvus keeps (ADR-0013): a chapter transcription split into sections, under
 * `<data dir>/books/<id>/`. Besides uploads.ts, this is the one
 * module allowed to write inside a source root, and only there. A book is written whole: into a
 * temporary folder first, then renamed into place, so a failed or interrupted write never leaves
 * half a book behind.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { DEFAULT_MAX_FILE_BYTES } from './files.ts'
import { createFolderSource } from './folder.ts'
import { resolveInside } from './paths.ts'
import type { Role, Source, SourceConfig } from './types.ts'

/** A file in a book, by its path inside the book (`/` separators). Figures are bytes. */
export type BookFile = { path: string; data: string | Uint8Array }

/** The reading copy is reference text; nothing else in a book is indexed. */
export const BOOK_ROLES: { glob: string; role: Role }[] = [{ glob: 'ch*/*.md', role: 'reference' }]

/** The metadata and the byte copies of the transcription stay out of the index and the rail. */
export const BOOK_IGNORE: readonly string[] = ['book.yaml', 'original/**']

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Where books live inside Corvus's data dir. */
export function booksDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'books')
}

/** Problems with a book's files, one per line; empty when they can be written. */
export function checkBookFiles(files: readonly BookFile[]): string[] {
  const errors: string[] = []
  if (!files.some((f) => f.path === 'book.yaml')) errors.push('A book needs a book.yaml')
  const seen = new Set<string>()
  for (const file of files) {
    if (!file.path.split('/').every((s) => SEGMENT.test(s))) {
      errors.push(`Invalid file path: ${file.path}`)
    }
    if (seen.has(file.path)) errors.push(`Duplicate file: ${file.path}`)
    seen.add(file.path)
    if (typeof file.data === 'string') {
      if (Buffer.byteLength(file.data, 'utf8') > DEFAULT_MAX_FILE_BYTES) {
        errors.push(`${file.path} is larger than ${DEFAULT_MAX_FILE_BYTES / 1024} KB`)
      }
      if (file.data.includes('\0')) errors.push(`${file.path} looks like a binary file`)
    }
  }
  return errors
}

/**
 * Writes a book's files and returns its folder, the source's root. Without `replace` it fails if
 * the book exists; with it, the old folder is swapped out only once the new one is complete.
 */
export async function writeBook(
  booksDir: string,
  id: string,
  files: readonly BookFile[],
  opts: { replace?: boolean } = {},
): Promise<string> {
  const errors = checkBookFiles(files)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const dir = resolve(booksDir)
  const root = join(dir, id)
  assertBookRoot(booksDir, root)
  await mkdir(dir, { recursive: true })

  const staging = join(dir, `.staging-${id}-${randomUUID()}`)
  await mkdir(staging)
  try {
    for (const file of files) {
      const target = join(staging, ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, file.data, { flag: 'wx' })
    }
    let previous: string | null = null
    try {
      await rename(staging, root)
    } catch (err) {
      if (!isExistsError(err)) throw err
      if (!opts.replace) throw new Error(`A book folder already exists for ${id}`)
      previous = join(dir, `.previous-${id}-${randomUUID()}`)
      await rename(root, previous)
      await rename(staging, root)
    }
    if (previous) await rm(previous, { recursive: true, force: true })
  } catch (err) {
    await rm(staging, { recursive: true, force: true })
    throw err
  }
  return root
}

/** Deletes a book's folder. Refuses anything that isn't directly under `booksDir`. */
export async function removeBook(booksDir: string, root: string): Promise<void> {
  assertBookRoot(booksDir, root)
  await rm(resolve(root), { recursive: true, force: true })
}

function assertBookRoot(booksDir: string, root: string): void {
  const resolved = resolve(root)
  if (dirname(resolved) !== resolve(booksDir) || basename(resolved).startsWith('.')) {
    throw new Error(`Not a book folder: ${root}`)
  }
}

function isExistsError(err: unknown): boolean {
  // rename onto a non-empty folder fails with ENOTEMPTY on Linux and EEXIST elsewhere.
  return (
    err instanceof Error && 'code' in err && (err.code === 'ENOTEMPTY' || err.code === 'EEXIST')
  )
}

/** A book: its folder read like a folder source, with fixed roles and its metadata unindexed. */
export function createBookSource(id: string, root: string, config: SourceConfig = {}): Source {
  const ignore = [...BOOK_IGNORE, ...(config.ignore ?? [])]
  return {
    ...createFolderSource(
      id,
      root,
      { ...config, ignore, roles: BOOK_ROLES },
      { readOnlyListed: false },
    ),
    kind: 'book',
  }
}

const FIGURE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}

/** A figure of a book, from its `assets/` folder, for the Reader to show. */
export async function readBookFigure(
  root: string,
  path: string,
): Promise<{ data: Buffer; type: string }> {
  const segments = path.split('/')
  const ext = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  const type = FIGURE_TYPES[ext]
  if (segments[0] !== 'assets' || !segments.every((s) => SEGMENT.test(s)) || !type) {
    throw new Error(`Not a figure of this book: ${path}`)
  }
  return { data: await readFile(await resolveInside(root, path)), type }
}

/**
 * Every file of a book as it is on disk, figures and metadata included, so a chapter can be
 * added or replaced while the rest of the book is written back unchanged.
 */
export async function readBookFiles(root: string): Promise<BookFile[]> {
  const files: BookFile[] = []
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, path)
      else if (entry.isFile()) files.push({ path, data: await readFile(full) })
    }
  }
  await walk(resolve(root), '')
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
