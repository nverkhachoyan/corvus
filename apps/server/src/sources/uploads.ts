/**
 * Corvus's own copies of uploaded files (ADR-0006). This is the one module allowed to write
 * inside a source root, and only under `<data dir>/uploads/<id>/`.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { DEFAULT_MAX_FILE_BYTES } from './files.ts'
import { createFolderSource } from './folder.ts'
import type { Source, SourceConfig } from './types.ts'

export const UPLOAD_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.mdx']
export const MAX_UPLOAD_BYTES = DEFAULT_MAX_FILE_BYTES

/** Where uploaded copies live inside Corvus's data dir. */
export function uploadsDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'uploads')
}

export type UploadCheck = { ok: true; name: string } | { ok: false; error: string }

/** The file name an upload is stored under, or why it can't be uploaded. */
export function checkUpload(name: string, text: string): UploadCheck {
  const trimmed = name.trim()
  // A browser sends a bare name, but never trust it to have no folders in it.
  const base = basename(trimmed.replaceAll('\\', '/'))
  if (base !== trimmed || base === '' || base.startsWith('.')) {
    return { ok: false, error: `Invalid file name: ${name}` }
  }
  if (!UPLOAD_EXTENSIONS.includes(extname(base).toLowerCase())) {
    return {
      ok: false,
      error: `Only Markdown files can be uploaded (.md, .markdown, .mdx): ${base}`,
    }
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_UPLOAD_BYTES) {
    return { ok: false, error: `${base} is larger than ${MAX_UPLOAD_BYTES / 1024} KB` }
  }
  if (text.includes('\0')) {
    return { ok: false, error: `${base} looks like a binary file, not Markdown` }
  }
  return { ok: true, name: base }
}

/** Writes the copy and returns its folder, the source's root. Fails if the folder exists. */
export async function writeUpload(
  uploadsDir: string,
  id: string,
  name: string,
  text: string,
): Promise<string> {
  const root = join(resolve(uploadsDir), id)
  assertUploadRoot(uploadsDir, root)
  await mkdir(resolve(uploadsDir), { recursive: true })
  try {
    await mkdir(root)
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'EEXIST') {
      throw new Error(`An upload folder already exists for ${id}`)
    }
    throw err
  }
  await writeFile(join(root, name), text, { encoding: 'utf8', flag: 'wx' })
  return root
}

/** Deletes an upload's folder. Refuses anything that isn't directly under `uploadsDir`. */
export async function removeUpload(uploadsDir: string, root: string): Promise<void> {
  assertUploadRoot(uploadsDir, root)
  await rm(resolve(root), { recursive: true, force: true })
}

function assertUploadRoot(uploadsDir: string, root: string): void {
  const resolved = resolve(root)
  if (dirname(resolved) !== resolve(uploadsDir) || basename(resolved).startsWith('.')) {
    throw new Error(`Not an upload folder: ${root}`)
  }
}

/** An uploaded file: its folder read like a folder source, holding the one file. */
export function createFileSource(id: string, root: string, config: SourceConfig = {}): Source {
  return { ...createFolderSource(id, root, config), kind: 'file' }
}
