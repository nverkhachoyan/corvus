import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { comparePaths, isBinaryFile, isEnoent, maxBytesFor, readSourceFile } from './files.ts'
import { isIncluded, resolveInside } from './paths.ts'
import type { Entry, LineRange, Source, SourceConfig } from './types.ts'

const SKIPPED_DIRS = new Set(['.git', 'node_modules'])

export function createFolderSource(id: string, root: string, config: SourceConfig = {}): Source {
  const resolvedRoot = resolve(root)
  const maxFileBytes = maxBytesFor(config)

  return {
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
      return readSourceFile(resolvedRoot, relPath, maxFileBytes, range)
    },

    async version(relPath: string): Promise<string> {
      const fullPath = await resolveInside(resolvedRoot, relPath)
      const bytes = await readFile(fullPath)
      const hex = createHash('sha256').update(bytes).digest('hex')
      return `sha256:${hex}`
    },
  }
}
