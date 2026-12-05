import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { removeInside, writeInside } from './edits.ts'
import { comparePaths, isBinaryFile, isEnoent, maxBytesFor, readSourceFile } from './files.ts'
import {
  hasSkippedSegment,
  isIncluded,
  notListedError,
  resolveInside,
  SKIPPED_DIRS,
} from './paths.ts'
import type { Entry, LineRange, Source, SourceConfig } from './types.ts'

export type FolderSourceOptions = {
  /**
   * Refuse to read paths `list()` would leave out. Default true. Books turn it off: Corvus
   * reads its own `book.yaml` and `original/` copy, which their listing hides.
   */
  readOnlyListed?: boolean
  /** Give it `writeFile` and `deleteFile`, for a folder source the agent may edit. */
  writable?: boolean
}

export function createFolderSource(
  id: string,
  root: string,
  config: SourceConfig = {},
  options: FolderSourceOptions = {},
): Source {
  const resolvedRoot = resolve(root)
  const maxFileBytes = maxBytesFor(config)

  /** Whether `list()` could return `relPath`, judged by its path alone. */
  const readOnlyListed = options.readOnlyListed ?? true

  function assertListed(relPath: string): void {
    if (!readOnlyListed) return
    if (hasSkippedSegment(relPath) || !isIncluded(config, relPath)) {
      throw notListedError(relPath)
    }
  }

  const edits: Pick<Source, 'writeFile' | 'deleteFile'> = options.writable
    ? {
        async writeFile(relPath: string, text: string): Promise<void> {
          assertWritable(relPath)
          await writeInside(resolvedRoot, relPath, text, maxFileBytes)
        },
        async deleteFile(relPath: string): Promise<void> {
          assertWritable(relPath)
          await removeInside(resolvedRoot, relPath)
        },
      }
    : {}

  function assertWritable(relPath: string): void {
    if (hasSkippedSegment(relPath) || !isIncluded(config, relPath)) {
      throw new Error(`Not part of this source, so not editable: ${relPath}`)
    }
  }

  return {
    ...edits,
    id,
    kind: 'folder',
    root: resolvedRoot,
    config,

    async list(): Promise<Entry[]> {
      const realRoot = await realpath(resolvedRoot)
      const entries: Entry[] = []

      async function walk(dirPath: string, relPrefix: string): Promise<void> {
        const dirents = await readdir(dirPath, { withFileTypes: true })
        for (const dirent of dirents) {
          if (dirent.isSymbolicLink()) {
            continue
          }
          const relPath = relPrefix ? `${relPrefix}/${dirent.name}` : dirent.name
          const fullPath = join(dirPath, dirent.name)

          if (dirent.isDirectory()) {
            if (SKIPPED_DIRS.has(dirent.name)) {
              continue
            }
            await walk(fullPath, relPath)
            continue
          }

          if (!dirent.isFile()) {
            continue
          }
          if (!isIncluded(config, relPath)) {
            continue
          }

          let info: Awaited<ReturnType<typeof lstat>>
          try {
            info = await lstat(fullPath)
          } catch (err) {
            if (isEnoent(err)) continue
            throw err
          }

          if (info.isSymbolicLink() || !info.isFile() || info.size > maxFileBytes) {
            continue
          }

          let binary: boolean
          try {
            binary = await isBinaryFile(fullPath, info.size)
          } catch (err) {
            if (isEnoent(err)) continue
            throw err
          }

          if (binary) {
            continue
          }

          entries.push({ path: relPath, size: info.size })
        }
      }

      await walk(realRoot, '')
      entries.sort(comparePaths)
      return entries
    },

    async read(relPath: string, range?: LineRange): Promise<string> {
      assertListed(relPath)
      return readSourceFile(resolvedRoot, relPath, maxFileBytes, range)
    },

    async version(relPath: string): Promise<string> {
      assertListed(relPath)
      const fullPath = await resolveInside(resolvedRoot, relPath)
      const bytes = await readFile(fullPath)
      const hex = createHash('sha256').update(bytes).digest('hex')
      return `sha256:${hex}`
    },
  }
}
