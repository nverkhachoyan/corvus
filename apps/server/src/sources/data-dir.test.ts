import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { addSource, loadSource } from '../registry.ts'
import { openDb, openMemoryDb } from '../store/db.ts'
import { createFolderSource } from './folder.ts'
import { createGitSource } from './git.ts'
import { isInDataDir } from './paths.ts'
import type { Source } from './types.ts'

const run = promisify(execFile)

async function notesWithDataDir(): Promise<string> {
  const root = await tempDir('corvus-datadir-')
  await writeFile(join(root, 'a.md'), '# Notes\n\nhello\n')
  await mkdir(join(root, 'data', 'books', 'bk'), { recursive: true })
  await writeFile(join(root, 'data', 'corvus.db'), 'not really sqlite\n')
  await writeFile(join(root, 'data', 'corvus.db-wal'), 'wal\n')
  await writeFile(join(root, 'data', 'books', 'bk', 'ch.md'), '# Copy\n')
  await writeFile(join(root, 'stray.corvus.db.md'), 'kept\n')
  await writeFile(join(root, 'corvus.db-shm'), 'stray shm\n')
  return root
}

async function expectDataDirHidden(source: Source): Promise<void> {
  expect((await source.list()).map((e) => e.path)).toEqual(['a.md', 'stray.corvus.db.md'])
  for (const path of ['data/corvus.db', 'data/books/bk/ch.md', 'corvus.db-shm']) {
    await expect(source.read(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(source.version(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(source.writeFile?.(path, 'x\n', null)).rejects.toThrow(/not editable/)
    await expect(source.deleteFile?.(path, 'x\n')).rejects.toThrow(/not editable/)
  }
  await expect(source.writeFile?.('data/new.md', 'x\n', null)).rejects.toThrow(/not editable/)
  expect(existsSync(join(source.root, 'data', 'new.md'))).toBe(false)
}

describe("Corvus's data directory inside a source", () => {
  it('is hidden from folder sources', async () => {
    const root = await notesWithDataDir()
    await expectDataDirHidden(createFolderSource('notes', root, {}, { writable: true }))
  })

  it('is hidden from git sources, tracked or not', async () => {
    const root = await notesWithDataDir()
    await git(root, 'init')
    await commitAll(root, 'initial')
    await expectDataDirHidden(await createGitSource('notes', root, {}, { writable: true }))
  })

  it('treats a source whose root is a data dir as empty', async () => {
    const root = await notesWithDataDir()
    const source = createFolderSource('data', join(root, 'data'))
    expect(await source.list()).toEqual([])
    await expect(source.read('books/bk/ch.md')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('caches data-dir lookups per directory', async () => {
    const root = await notesWithDataDir()
    const cache = new Map<string, boolean>()
    expect(await isInDataDir(root, 'data/books/bk/ch.md', cache)).toBe(true)
    expect(await isInDataDir(root, 'notes/a.md', cache)).toBe(false)
    expect(cache).toEqual(
      new Map([
        ['', false],
        ['data', true],
        ['notes', false],
      ]),
    )
  })

  it('refuses to add a folder or git source at or inside a data dir', async () => {
    const root = await notesWithDataDir()
    const db = openMemoryDb()
    for (const rootPath of [join(root, 'data'), join(root, 'data', 'books')]) {
      await expect(
        addSource(db, { notebookId: 'default', id: 'd', kind: 'folder', rootPath }),
      ).rejects.toThrow(/inside Corvus's data directory/)
    }
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: root })
  })

  it("keeps the server's WAL when another process opens the database after indexing", async () => {
    const root = await tempDir('corvus-datadir-wal-')
    await writeFile(join(root, 'a.md'), '# Notes\n')
    const dataDir = join(root, 'data')
    const db = openDb(dataDir)
    db.exec("INSERT INTO notebooks (id, name, created_at) VALUES ('nb2', 'Second', 'now')")

    const source = createFolderSource('notes', root)
    await source.list()
    for (const name of ['corvus.db', 'corvus.db-wal', 'corvus.db-shm']) {
      await source.read(`data/${name}`).catch(() => {})
    }

    const other = `const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(process.argv[1])
      db.prepare('SELECT count(*) AS n FROM notebooks').get()
      db.close()`
    await run(process.execPath, ['-e', other, join(dataDir, 'corvus.db')])

    expect(existsSync(join(dataDir, 'corvus.db-wal'))).toBe(true)
    db.close()
  })
})

async function repoWithDataDir(): Promise<string> {
  const root = await notesWithDataDir()
  await git(root, 'init', '-q')
  await git(root, 'config', 'user.name', 'Test User')
  await git(root, 'config', 'user.email', 'test@example.com')
  return root
}

async function gitOut(root: string, ...args: string[]): Promise<string[]> {
  return (await git(root, ...args)).split('\n').filter((line) => line.length > 0)
}

describe("git commands with Corvus's data directory in the working tree", () => {
  it('refuses writes that would stage or stash away an untracked data dir', async () => {
    const root = await repoWithDataDir()
    const source = await createGitSource('notes', root, {}, { writable: true })
    for (const [command, args] of [
      ['add', ['-A']],
      ['add', ['.']],
      ['stash', ['push', '-u']],
      ['commit', ['-am', 'x']],
    ] as const) {
      await expect(source.git?.(command, [...args])).rejects.toThrow(
        /Corvus's data directory \(\.\/, data\/\)/,
      )
    }
    expect(await gitOut(root, 'ls-files', '--cached')).toEqual([])
    expect(existsSync(join(root, 'data', 'corvus.db'))).toBe(true)
    expect((await source.git?.('status', ['--short']))?.stdout).toContain('data/')
  })

  it('lets the agent untrack a committed data dir, ignore it, then commit', async () => {
    const root = await repoWithDataDir()
    await commitAll(root, 'oops, data committed')
    const source = await createGitSource('notes', root, {}, { writable: true })
    await expect(source.git?.('checkout', ['HEAD', '--', 'data'])).rejects.toThrow(/Refusing/)
    await expect(source.git?.('rm', ['-r', 'data'])).rejects.toThrow(/Refusing/)

    await source.git?.('rm', ['-r', '-q', '--cached', 'data', 'corvus.db-shm'])
    await writeFile(join(root, '.gitignore'), 'data/\ncorvus.db-shm\n')
    await source.git?.('add', ['-A'])
    await source.git?.('commit', ['-m', 'ignore the data dir'])

    expect(await gitOut(root, 'ls-files')).toEqual(['.gitignore', 'a.md', 'stray.corvus.db.md'])
    expect(existsSync(join(root, 'data', 'corvus.db'))).toBe(true)
    await source.git?.('reset', ['--soft', 'HEAD~1'])
  })

  it('allows writes when the data dir is ignored, but never stash --all', async () => {
    const root = await repoWithDataDir()
    await writeFile(join(root, '.gitignore'), 'data/\ncorvus.db-shm\n')
    const source = await createGitSource('notes', root, {}, { writable: true })
    await source.git?.('add', ['-A'])
    expect(await gitOut(root, 'diff', '--cached', '--name-only')).toEqual([
      '.gitignore',
      'a.md',
      'stray.corvus.db.md',
    ])
    await source.git?.('commit', ['-m', 'initial'])
    await expect(source.git?.('stash', ['push', '--all'])).rejects.toThrow(/"--all" is not allowed/)
    await expect(source.git?.('stash', ['-a'])).rejects.toThrow(/"-a" is not allowed/)
    expect(existsSync(join(root, 'data', 'corvus.db'))).toBe(true)
  })

  it("guards the server's own data dir even when only its database files are ignored", async () => {
    const root = await tempDir('corvus-datadir-own-')
    await writeFile(join(root, 'a.md'), '# Notes\n')
    await writeFile(join(root, '.gitignore'), 'corvus.db*\n')
    await git(root, 'init', '-q')
    const db = openDb(join(root, 'data'))
    await mkdir(join(root, 'data', 'uploads'), { recursive: true })
    await writeFile(join(root, 'data', 'uploads', 'book.pdf'), '%PDF-1.7\n')
    try {
      await addSource(db, { notebookId: 'default', id: 'repo', kind: 'git', rootPath: root })
      const source = await loadSource(db, 'repo')
      await expect(source.git?.('add', ['-A'])).rejects.toThrow(/data directory \(data\/\)/)

      const outside = await createGitSource('repo', root, {}, { writable: true })
      await outside.git?.('add', ['a.md'])
      expect(await gitOut(root, 'diff', '--cached', '--name-only')).toEqual(['a.md'])
    } finally {
      db.close()
    }
  })

  it('ignores data dirs outside the repository', async () => {
    const root = await tempDir('corvus-datadir-outside-')
    await writeFile(join(root, 'a.md'), '# Notes\n')
    await git(root, 'init', '-q')
    const elsewhere = await tempDir('corvus-datadir-elsewhere-')
    const source = await createGitSource(
      'repo',
      root,
      {},
      { writable: true, dataDirs: [elsewhere] },
    )
    await source.git?.('add', ['-A'])
    expect(await gitOut(root, 'diff', '--cached', '--name-only')).toEqual(['a.md'])
  })
})
