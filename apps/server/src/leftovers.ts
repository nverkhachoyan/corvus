import type { DatabaseSync } from 'node:sqlite'
import { withSourceLock } from './source-lock.ts'
import { bookLeftoverIds, removeBookLeftovers, restoreReplacedBook } from './sources/books.ts'
import { cloneLeftoverIds, removeCloneLeftovers } from './sources/remote.ts'
import { removeUploadLeftovers, uploadLeftoverIds } from './sources/uploads.ts'

export type LeftoverDirs = { booksDir: string; uploadsDir: string; reposDir: string }

type Area = {
  ids: (dir: string) => Promise<string[]>
  restore?: (dir: string, id: string) => Promise<string | null>
  remove: (dir: string, id: string) => Promise<number>
  dir: (dirs: LeftoverDirs) => string
}

const AREAS: readonly Area[] = [
  {
    ids: bookLeftoverIds,
    restore: restoreReplacedBook,
    remove: removeBookLeftovers,
    dir: (d) => d.booksDir,
  },
  { ids: uploadLeftoverIds, remove: removeUploadLeftovers, dir: (d) => d.uploadsDir },
  { ids: cloneLeftoverIds, remove: removeCloneLeftovers, dir: (d) => d.reposDir },
]

/**
 * Removes the folders and temp files that writes and deletes cut off by a crash or a kill left in
 * the data dir, after putting back a book whose replace stopped with its only copy moved aside. Each id is tidied under its source lock, so nothing another process (a CLI
 * command beside `corvus serve`) is writing right now is touched.
 */
export async function tidyLeftovers(
  db: DatabaseSync,
  dirs: LeftoverDirs,
  opts: { signal?: AbortSignal; log?: (line: string) => void } = {},
): Promise<number> {
  let removed = 0
  for (const area of AREAS) {
    const dir = area.dir(dirs)
    for (const id of await area.ids(dir)) {
      if (opts.signal?.aborted) return removed
      try {
        removed += await withSourceLock(
          db,
          id,
          async () => {
            const restored = await area.restore?.(dir, id)
            if (restored) {
              opts.log?.(
                `${id}: put back the copy an interrupted replace moved aside (${restored})`,
              )
            }
            return area.remove(dir, id)
          },
          opts.signal,
        )
      } catch (err) {
        if (opts.signal?.aborted) return removed
        opts.log?.(
          `${id}: could not remove leftovers: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
  }
  return removed
}

/** Tidies leftovers in the background; close() stops it and waits for the id in hand. */
export function startLeftoverTidy(
  db: DatabaseSync,
  dirs: LeftoverDirs,
  opts: { log: (line: string) => void },
): { close(): Promise<void> } {
  const stop = new AbortController()
  const done = tidyLeftovers(db, dirs, { signal: stop.signal, log: opts.log })
    .then((removed) => {
      if (removed > 0) {
        opts.log(
          `corvus: removed ${removed} leftover folder(s) and file(s) from interrupted writes`,
        )
      }
    })
    .catch((err: unknown) => {
      if (!stop.signal.aborted) opts.log(err instanceof Error ? err.message : String(err))
    })
  return {
    async close() {
      stop.abort()
      await done
    },
  }
}
