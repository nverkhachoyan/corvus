import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { type LeftoverDirs, tidyLeftovers } from './leftovers.ts'
import { withSourceLock } from './source-lock.ts'
import { openDb } from './store/db.ts'

const dbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
})

async function dataDir(): Promise<{ db: DatabaseSync; dirs: LeftoverDirs }> {
  const dir = await tempDir('corvus-leftovers-')
  const db = openDb(join(dir, 'corvus.db'))
  dbs.push(db)
  const dirs = {
    booksDir: join(dir, 'books'),
    uploadsDir: join(dir, 'uploads'),
    reposDir: join(dir, 'repos'),
  }
  for (const d of Object.values(dirs)) await mkdir(d)
  return { db, dirs }
}

async function plant(path: string): Promise<string> {
  await mkdir(join(path, 'sub'), { recursive: true })
  await writeFile(join(path, 'sub', 'file.md'), '# Left behind\n')
  return path
}

describe('tidyLeftovers', () => {
  it('removes every kind of leftover and nothing a source or anyone else owns', async () => {
    const { db, dirs } = await dataDir()
    const { booksDir, uploadsDir, reposDir } = dirs
    await plant(join(booksDir, `.removing-old-book-${randomUUID()}`))
    await plant(join(booksDir, `.staging-new-book-${randomUUID()}`))
    await plant(join(booksDir, `.previous-kept-${randomUUID()}`))
    await plant(join(uploadsDir, `.removing-notes-${randomUUID()}`))
    await plant(join(reposDir, `.cloning-big-repo-${randomUUID()}`))
    await plant(join(reposDir, `.removing-big-repo-${randomUUID()}`))
    await plant(join(booksDir, 'kept', 'ch01'))
    await writeFile(join(booksDir, 'kept', 'ch01', `.tmp-${randomUUID()}`), '## Half\n')
    await writeFile(join(booksDir, 'kept', 'book.yaml'), 'title: Kept\n')
    // Not shaped like anything Corvus leaves: someone else's, or a name that only looks close.
    await plant(join(booksDir, '.staging-no-uuid'))
    await writeFile(join(booksDir, 'kept', 'ch01', '.corvus-0a1b2c3d4e5f.tmp'), 'x')
    await writeFile(join(booksDir, 'kept', 'ch01', '.tmp-notes.md'), 'x')
    await plant(join(uploadsDir, 'notes'))

    expect(await tidyLeftovers(db, dirs)).toBe(7)

    expect((await readdir(booksDir)).sort()).toEqual(['.staging-no-uuid', 'kept'])
    expect((await readdir(join(booksDir, 'kept', 'ch01'))).sort()).toEqual([
      '.corvus-0a1b2c3d4e5f.tmp',
      '.tmp-notes.md',
      'sub',
    ])
    expect(await readdir(uploadsDir)).toEqual(['notes'])
    expect(await readdir(reposDir)).toEqual([])
    expect(await tidyLeftovers(db, dirs)).toBe(0)
  })

  it('puts back a book whose replace stopped after moving its only copy aside', async () => {
    const { db, dirs } = await dataDir()
    const aside = await plant(join(dirs.booksDir, `.previous-bk-${randomUUID()}`))
    await writeFile(join(aside, 'book.yaml'), 'title: Old\n')
    await plant(join(dirs.booksDir, `.staging-bk-${randomUUID()}`))
    const lines: string[] = []

    expect(await tidyLeftovers(db, dirs, { log: (line) => lines.push(line) })).toBe(1)

    expect(await readdir(dirs.booksDir)).toEqual(['bk'])
    expect(await readFile(join(dirs.booksDir, 'bk', 'book.yaml'), 'utf8')).toBe('title: Old\n')
    expect(await readFile(join(dirs.booksDir, 'bk', 'sub', 'file.md'), 'utf8')).toBe(
      '# Left behind\n',
    )
    expect(lines).toEqual([
      `bk: put back the copy an interrupted replace moved aside (${basename(aside)})`,
    ])
    expect(await tidyLeftovers(db, dirs)).toBe(0)
  })

  it('waits for a write in hand on that id, in this process', async () => {
    const { db, dirs } = await dataDir()
    const staging = join(dirs.booksDir, `.staging-bk-${randomUUID()}`)
    const { promise: release, resolve: done } = Promise.withResolvers<void>()
    const { promise: planted, resolve: hasPlanted } = Promise.withResolvers<void>()
    const writing = withSourceLock(db, 'bk', async () => {
      await plant(staging)
      hasPlanted()
      await release
      // The write finishes the way writeBook does: the staged folder becomes the book.
      await rename(staging, join(dirs.booksDir, 'bk'))
    })
    await planted
    const tidying = tidyLeftovers(db, dirs)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(staging)).toBe(true)
    done()
    await writing
    expect(await tidying).toBe(0)
    expect(await readdir(dirs.booksDir)).toEqual(['bk'])
  })

  it('leaves an id another process holds alone until it lets go, and stops when asked', async () => {
    const { db, dirs } = await dataDir()
    const removing = await plant(join(dirs.uploadsDir, `.removing-notes-${randomUUID()}`))
    // A live holder elsewhere: this test's own pid, under another process's token.
    db.prepare(
      'INSERT INTO source_locks (source_id, token, host, pid, heartbeat_ms) VALUES (?, ?, ?, ?, ?)',
    ).run('notes', 'elsewhere', hostname(), process.pid, Date.now())

    const stop = new AbortController()
    const stopped = tidyLeftovers(db, dirs, { signal: stop.signal })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(existsSync(removing)).toBe(true)
    stop.abort()
    expect(await stopped).toBe(0)
    expect(existsSync(removing)).toBe(true)

    const tidying = tidyLeftovers(db, dirs)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(existsSync(removing)).toBe(true)
    db.prepare('DELETE FROM source_locks WHERE source_id = ?').run('notes')
    expect(await tidying).toBe(1)
    expect(existsSync(removing)).toBe(false)
  })

  it('does nothing when the data dir has no source folders yet', async () => {
    const dir = await tempDir('corvus-leftovers-empty-')
    const db = openDb(join(dir, 'corvus.db'))
    dbs.push(db)
    expect(
      await tidyLeftovers(db, {
        booksDir: join(dir, 'books'),
        uploadsDir: join(dir, 'uploads'),
        reposDir: join(dir, 'repos'),
      }),
    ).toBe(0)
  })
})
