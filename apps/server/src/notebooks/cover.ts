/**
 * Notebook cover images (M20): one optional PNG, JPEG or WebP per notebook, kept in Corvus's own
 * data dir at `<data dir>/notebooks/<id>/cover.<ext>`, never in a source.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { MAX_COVER_BYTES } from '@corvus/shared/notebooks'

export type CoverType = { ext: 'png' | 'jpg' | 'webp'; mediaType: string }

export type Cover = { file: string; version: string }

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const COVER_FILE = /^cover\.(png|jpg|webp)$/

/** Where notebooks' own files live inside Corvus's data dir. */
export function notebooksDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'notebooks')
}

/** A notebook's own folder, refusing ids that could leave `notebooksDir`. */
export function notebookDir(notebooksDir: string, id: string): string {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid notebook id: ${id}`)
  return join(resolve(notebooksDir), id)
}

/** The image type of `bytes` from their magic numbers, or null when it isn't one we take. */
export function sniffCover(bytes: Uint8Array): CoverType | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b)
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: 'png', mediaType: 'image/png' }
  }
  if (starts([0xff, 0xd8, 0xff])) return { ext: 'jpg', mediaType: 'image/jpeg' }
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return { ext: 'webp', mediaType: 'image/webp' }
  }
  return null
}

export function mediaTypeOf(file: string): string {
  if (file.endsWith('.png')) return 'image/png'
  if (file.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

export function getCover(db: DatabaseSync, notebookId: string): Cover | null {
  const row = db
    .prepare('SELECT cover_file, cover_version FROM notebooks WHERE id = ?')
    .get(notebookId)
  if (!row) return null
  const { cover_file: file, cover_version: version } = row
  if (typeof file !== 'string' || typeof version !== 'string' || !COVER_FILE.test(file)) {
    return null
  }
  return { file, version }
}

/** The cover's URL, versioned so a new upload is never served from a cache. */
export function coverUrl(notebookId: string, cover: Cover | null): string | null {
  return cover
    ? `/api/notebooks/${encodeURIComponent(notebookId)}/cover?v=${encodeURIComponent(cover.version)}`
    : null
}

/** Stores `bytes` as the notebook's cover, replacing any earlier one. */
export async function setCover(
  db: DatabaseSync,
  notebooksDir: string,
  notebookId: string,
  bytes: Uint8Array,
): Promise<Cover> {
  if (bytes.byteLength === 0) throw new Error('The image is empty')
  if (bytes.byteLength > MAX_COVER_BYTES) {
    throw new Error(`A cover can be at most ${MAX_COVER_BYTES / 1024 / 1024} MB`)
  }
  const type = sniffCover(bytes)
  if (!type) throw new Error('A cover must be a PNG, JPEG or WebP image')
  const dir = notebookDir(notebooksDir, notebookId)
  const previous = getCover(db, notebookId)
  const file = `cover.${type.ext}`
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, file), bytes)
  if (previous && previous.file !== file) await rm(join(dir, previous.file), { force: true })
  const cover = { file, version: `${Date.now().toString(36)}${randomBytes(3).toString('hex')}` }
  db.prepare('UPDATE notebooks SET cover_file = ?, cover_version = ? WHERE id = ?').run(
    cover.file,
    cover.version,
    notebookId,
  )
  return cover
}

/** Removes the notebook's cover; false when it had none. */
export async function removeCover(
  db: DatabaseSync,
  notebooksDir: string,
  notebookId: string,
): Promise<boolean> {
  const cover = getCover(db, notebookId)
  db.prepare('UPDATE notebooks SET cover_file = NULL, cover_version = NULL WHERE id = ?').run(
    notebookId,
  )
  if (!cover) return false
  await rm(join(notebookDir(notebooksDir, notebookId), cover.file), { force: true })
  return true
}

/** The cover's bytes and type, or null when there is none (or its file went missing). */
export async function readCover(
  db: DatabaseSync,
  notebooksDir: string,
  notebookId: string,
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const cover = getCover(db, notebookId)
  if (!cover) return null
  try {
    const bytes = await readFile(join(notebookDir(notebooksDir, notebookId), cover.file))
    return { bytes, mediaType: mediaTypeOf(cover.file) }
  } catch {
    return null
  }
}

/** Removes everything Corvus keeps for a deleted notebook. */
export async function removeNotebookDir(notebooksDir: string, notebookId: string): Promise<void> {
  await rm(notebookDir(notebooksDir, notebookId), { recursive: true, force: true })
}
