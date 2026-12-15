// Writes uploaded copies strictly under `<data dir>/uploads/<id>/`.
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { DEFAULT_MAX_FILE_BYTES } from './files.ts'
import { createFolderSource } from './folder.ts'
import { leftoversIn } from './leftovers.ts'
import type { Source, SourceConfig } from './types.ts'

const UPLOAD_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.mdx']
const MAX_UPLOAD_BYTES = DEFAULT_MAX_FILE_BYTES

export function uploadsDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'uploads')
}

export type UploadCheck = { ok: true; name: string } | { ok: false; error: string }

export function checkUpload(name: string, text: string): UploadCheck {
  const trimmed = name.trim()
  // Never trust client filenames not to contain directory separators.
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

// The caller holds the source lock for `id` and has checked that no source owns it, so a folder
// already there is left by an add or delete that didn't finish.
export async function writeUpload(
  uploadsDir: string,
  id: string,
  name: string,
  text: string,
): Promise<string> {
  const root = join(resolve(uploadsDir), id)
  assertUploadRoot(uploadsDir, root)
  await mkdir(resolve(uploadsDir), { recursive: true })
  await removeUpload(uploadsDir, root)
  await mkdir(root)
  await writeFile(join(root, name), text, { encoding: 'utf8', flag: 'wx' })
  return root
}

// Renamed aside first, so the id is free again even if removing the files then fails.
export async function removeUpload(uploadsDir: string, root: string): Promise<void> {
  assertUploadRoot(uploadsDir, root)
  const resolved = resolve(root)
  const removing = join(dirname(resolved), `.removing-${basename(resolved)}-${randomUUID()}`)
  try {
    await rename(resolved, removing)
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return
    throw err
  }
  await rm(removing, { recursive: true, force: true })
}

/** Ids of uploads whose delete was cut off after the folder was renamed aside. */
export async function uploadLeftoverIds(uploadsDir: string): Promise<string[]> {
  const ids = (await leftoversIn(resolve(uploadsDir), ['removing'])).map((l) => l.id)
  return [...new Set(ids)].sort()
}

/** Removes what a cut-off delete of upload `id` left; the caller holds the source lock for `id`. */
export async function removeUploadLeftovers(uploadsDir: string, id: string): Promise<number> {
  const dir = resolve(uploadsDir)
  assertUploadRoot(uploadsDir, join(dir, id))
  let removed = 0
  for (const leftover of await leftoversIn(dir, ['removing'])) {
    if (leftover.id !== id) continue
    await rm(join(dir, leftover.name), { recursive: true, force: true })
    removed++
  }
  return removed
}

function assertUploadRoot(uploadsDir: string, root: string): void {
  const resolved = resolve(root)
  if (dirname(resolved) !== resolve(uploadsDir) || basename(resolved).startsWith('.')) {
    throw new Error(`Not an upload folder: ${root}`)
  }
}

export function createFileSource(id: string, root: string, config: SourceConfig = {}): Source {
  return { ...createFolderSource(id, root, config), kind: 'file' }
}
