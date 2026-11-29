/**
 * Guides Corvus keeps (ADR-0008): a folder of Markdown sections under `<data dir>/guides/<id>/`.
 * Besides uploads.ts, this is the one module allowed to write inside a source root, and only
 * there. A guide is written whole: into a temporary folder first, then renamed into place, so a
 * failed or interrupted write never leaves half a guide behind.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { DEFAULT_MAX_FILE_BYTES } from './files.ts'
import { createFolderSource } from './folder.ts'
import type { Role, Source, SourceConfig } from './types.ts'

export type GuideFile = { name: string; text: string }

/** Every file in a guide has the guide role: a rewrite of reference text that cites it. */
export const GUIDE_ROLES: { glob: string; role: Role }[] = [{ glob: '**', role: 'guide' }]

/** Flat file names only: sections, an overview and the guide's metadata. */
const GUIDE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(md|yaml)$/

/** Where guides live inside Corvus's data dir. */
export function guidesDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'guides')
}

/** Problems with a guide's files, one per line; empty when they can be written. */
export function checkGuideFiles(files: readonly GuideFile[]): string[] {
  const errors: string[] = []
  if (!files.some((f) => f.name.endsWith('.md'))) {
    errors.push('A guide needs at least one Markdown section (.md)')
  }
  const seen = new Set<string>()
  for (const file of files) {
    if (!GUIDE_FILE_NAME.test(file.name)) {
      errors.push(`Invalid file name (flat .md or .yaml names only): ${file.name}`)
    }
    if (seen.has(file.name)) errors.push(`Duplicate file: ${file.name}`)
    seen.add(file.name)
    if (Buffer.byteLength(file.text, 'utf8') > DEFAULT_MAX_FILE_BYTES) {
      errors.push(`${file.name} is larger than ${DEFAULT_MAX_FILE_BYTES / 1024} KB`)
    }
    if (file.text.includes('\0')) errors.push(`${file.name} looks like a binary file`)
  }
  return errors
}

/**
 * Writes a guide's files and returns its folder, the source's root. Without `replace` it fails
 * if the guide exists; with it, the old folder is swapped out only once the new one is complete.
 */
export async function writeGuide(
  guidesDir: string,
  id: string,
  files: readonly GuideFile[],
  opts: { replace?: boolean } = {},
): Promise<string> {
  const errors = checkGuideFiles(files)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const dir = resolve(guidesDir)
  const root = join(dir, id)
  assertGuideRoot(guidesDir, root)
  await mkdir(dir, { recursive: true })

  const staging = join(dir, `.staging-${id}-${randomUUID()}`)
  await mkdir(staging)
  try {
    for (const file of files) {
      await writeFile(join(staging, file.name), file.text, { encoding: 'utf8', flag: 'wx' })
    }
    let previous: string | null = null
    try {
      await rename(staging, root)
    } catch (err) {
      if (!isExistsError(err)) throw err
      if (!opts.replace) throw new Error(`A guide folder already exists for ${id}`)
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

/** Deletes a guide's folder. Refuses anything that isn't directly under `guidesDir`. */
export async function removeGuide(guidesDir: string, root: string): Promise<void> {
  assertGuideRoot(guidesDir, root)
  await rm(resolve(root), { recursive: true, force: true })
}

function assertGuideRoot(guidesDir: string, root: string): void {
  const resolved = resolve(root)
  if (dirname(resolved) !== resolve(guidesDir) || basename(resolved).startsWith('.')) {
    throw new Error(`Not a guide folder: ${root}`)
  }
}

function isExistsError(err: unknown): boolean {
  // rename onto a non-empty folder fails with ENOTEMPTY on Linux and EEXIST elsewhere.
  return (
    err instanceof Error && 'code' in err && (err.code === 'ENOTEMPTY' || err.code === 'EEXIST')
  )
}

/** A guide: its folder read like a folder source, with every file in the guide role. */
export function createGuideSource(id: string, root: string, config: SourceConfig = {}): Source {
  return { ...createFolderSource(id, root, { ...config, roles: GUIDE_ROLES }), kind: 'guide' }
}
