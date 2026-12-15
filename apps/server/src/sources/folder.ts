import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { removeInside, writeInside } from './edits.ts'
import { comparePaths, isBinaryFile, isEnoent, maxBytesFor, readSourceFile } from './files.ts'
import {
  DATA_DIR_MARKER,
  hasSkippedSegment,
  isDatabaseFileName,
  isEditTempName,
  isIncluded,
  isInDataDir,
  isSkippedDirName,
  notListedError,
  resolveInside,
} from './paths.ts'
import type { Entry, LineRange, Source, SourceConfig } from './types.ts'

export type FolderSourceOptions = {
  // Default true; books disable this to read hidden `book.yaml` and `original/`.
  readOnlyListed?: boolean
  writable?: boolean
}

function versionOf(bytes: Buffer): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

export function createFolderSource(
  id: string,
  root: string,
  config: SourceConfig = {},
  options: FolderSourceOptions = {},
): Source {
  const resolvedRoot = resolve(root)
  const maxFileBytes = maxBytesFor(config)

  const readOnlyListed = options.readOnlyListed ?? true

  async function assertListed(relPath: string): Promise<void> {
    if (await isInDataDir(resolvedRoot, relPath)) throw notListedError(relPath)
    if (!readOnlyListed) return
    if (hasSkippedSegment(relPath) || !isIncluded(config, relPath)) {
      throw notListedError(relPath)
    }
  }

  const edits: Pick<Source, 'writeFile' | 'deleteFile'> = options.writable
    ? {
        async writeFile(relPath: string, text: string, expected: string | null): Promise<string> {
          await assertWritable(relPath)
          await writeInside(resolvedRoot, relPath, text, maxFileBytes, expected)
          return versionOf(Buffer.from(text, 'utf8'))
        },
        async deleteFile(relPath: string, expected: string): Promise<void> {
          await assertWritable(relPath)
          await removeInside(resolvedRoot, relPath, expected)
        },
      }
    : {}

  async function assertWritable(relPath: string): Promise<void> {
    if (
      hasSkippedSegment(relPath) ||
      !isIncluded(config, relPath) ||
      (await isInDataDir(resolvedRoot, relPath))
    ) {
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
        if (dirents.some((d) => d.name === DATA_DIR_MARKER)) return
        for (const dirent of dirents) {
          if (dirent.isSymbolicLink()) {
            continue
          }
          const relPath = relPrefix ? `${relPrefix}/${dirent.name}` : dirent.name
          const fullPath = join(dirPath, dirent.name)

          if (dirent.isDirectory()) {
            if (isSkippedDirName(dirent.name)) {
              continue
            }
            await walk(fullPath, relPath)
            continue
          }

          if (!dirent.isFile() || isDatabaseFileName(dirent.name) || isEditTempName(dirent.name)) {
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
      await assertListed(relPath)
      return readSourceFile(resolvedRoot, relPath, maxFileBytes, range)
    },

    async version(relPath: string): Promise<string> {
      await assertListed(relPath)
      const fullPath = await resolveInside(resolvedRoot, relPath)
      return versionOf(await readFile(fullPath))
    },
  }
}
