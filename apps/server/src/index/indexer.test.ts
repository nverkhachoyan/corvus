import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { git, tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createFolderSource } from '../sources/folder.ts'
import { createGitSource } from '../sources/git.ts'
import type { Source } from '../sources/types.ts'
import { openMemoryDb } from '../store/db.ts'
import { indexPath, indexSource, isIndexable, SourceRemovedError } from './indexer.ts'

const openDbs: DatabaseSync[] = []

function makeDb(): DatabaseSync {
  const db = openMemoryDb()
  openDbs.push(db)
  return db
}

function registerSourceRow(db: DatabaseSync, id: string, kind: 'git' | 'folder', rootPath: string) {
  db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(id, kind, rootPath)
}

function queryRows<T>(
  rows: Record<string, unknown>[],
  mapper: (row: Record<string, unknown>) => T,
): T[] {
  return rows.map(mapper)
}

function getString(row: Record<string, unknown> | undefined, key: string): string {
  const val = row?.[key]
  if (typeof val !== 'string') {
    throw new Error(`Expected string for ${key}`)
  }
  return val
}

function getNumber(row: Record<string, unknown> | undefined, key: string): number {
  const val = row?.[key]
  if (typeof val !== 'number') {
    throw new Error(`Expected number for ${key}`)
  }
  return val
}

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
})

describe('indexer', () => {
  it('throws a clear error when the sources row does not exist', async () => {
    const dir = await tempDir('corvus-idx-nosrc-')
    await writeFile(join(dir, 'a.md'), '# Title\nhello\n')
    const db = makeDb()
    const source = createFolderSource('missing', dir)

    await expect(indexSource(db, source)).rejects.toThrow(/missing.*does not exist/i)
    await expect(indexPath(db, source, 'a.md')).rejects.toThrow(/missing.*does not exist/i)
  })

  it('reports a source removed mid-index as SourceRemovedError', async () => {
    const dir = await tempDir('corvus-idx-removed-')
    await writeFile(join(dir, 'a.md'), '# A\nfirst file\n')
    await writeFile(join(dir, 'b.md'), '# B\nsecond file\n')
    const db = makeDb()
    db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
      'gone',
      'folder',
      dir,
    )
    const folder = createFolderSource('gone', dir)
    let deleted = false
    const source: Source = {
      ...folder,
      list: () => folder.list(),
      read: (path, range) => folder.read(path, range),
      version: async (path) => {
        if (!deleted) {
          deleted = true
          db.prepare('DELETE FROM sources WHERE id = ?').run('gone')
        }
        return folder.version(path)
      },
    }

    await expect(indexSource(db, source)).rejects.toThrow(SourceRemovedError)
    expect(db.prepare('SELECT COUNT(*) AS n FROM chunks').get()).toEqual({ n: 0 })
  })

  it('indexes a folder source incrementally without rewriting unchanged rows, handles edits, deletes, and roles', async () => {
    const dir = await tempDir('corvus-idx-folder-')
    await mkdir(join(dir, 'chapters'), { recursive: true })
    await mkdir(join(dir, 'exercises'), { recursive: true })

    await writeFile(
      join(dir, 'chapters', 'ch01.md'),
      '# Chapter 1\nOverview of file descriptors.\n\n## Details\nRead and write syscalls.\n',
    )
    await writeFile(
      join(dir, 'exercises', 'main.c'),
      '#include <sys/stat.h>\n\nint check_inode(struct stat *st) {\n  return (int)st->st_ino;\n}\n',
    )
    await writeFile(join(dir, 'WORKBENCH.md'), '# Progress\nCompleted chapter 1.\n')
    await writeFile(join(dir, 'empty.md'), '')

    const db = makeDb()
    registerSourceRow(db, 'study', 'folder', dir)

    const source = createFolderSource('study', dir, {
      roles: [
        { glob: 'chapters/**', role: 'reference' },
        { glob: '**/WORKBENCH.md', role: 'progress' },
      ],
    })

    // First index adds all non-empty files
    const stats1 = await indexSource(db, source)
    expect(stats1.added).toBe(3)
    expect(stats1.updated).toBe(0)
    expect(stats1.removed).toBe(0)
    expect(stats1.unchanged).toBe(0)
    expect(stats1.chunks).toBeGreaterThanOrEqual(3)

    const sourceRow = db.prepare('SELECT last_indexed_at FROM sources WHERE id = ?').get('study')
    expect(getString(sourceRow, 'last_indexed_at')).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    // Verify roles stored from config
    const roleRows = queryRows(
      db
        .prepare('SELECT DISTINCT path, role FROM chunks WHERE source_id = ? ORDER BY path')
        .all('study'),
      (row) => ({ path: getString(row, 'path'), role: getString(row, 'role') }),
    )
    expect(roleRows).toEqual([
      { path: 'WORKBENCH.md', role: 'progress' },
      { path: 'chapters/ch01.md', role: 'reference' },
      { path: 'exercises/main.c', role: 'work' },
    ])

    const initialChunks = queryRows(
      db.prepare('SELECT id, path FROM chunks WHERE source_id = ? ORDER BY id').all('study'),
      (row) => ({ id: getNumber(row, 'id'), path: getString(row, 'path') }),
    )

    // Second index is all unchanged and does not rewrite rows (chunk ids preserved)
    const stats2 = await indexSource(db, source)
    expect(stats2.added).toBe(0)
    expect(stats2.updated).toBe(0)
    expect(stats2.removed).toBe(0)
    expect(stats2.unchanged).toBe(3)
    expect(stats2.chunks).toBe(stats1.chunks)

    const afterUnchangedChunks = queryRows(
      db.prepare('SELECT id, path FROM chunks WHERE source_id = ? ORDER BY id').all('study'),
      (row) => ({ id: getNumber(row, 'id'), path: getString(row, 'path') }),
    )
    expect(afterUnchangedChunks).toEqual(initialChunks)

    // Edit one file: only that file is updated; other chunk ids remain unchanged
    await writeFile(
      join(dir, 'exercises', 'main.c'),
      '#include <sys/stat.h>\n\nint check_inode(struct stat *st) {\n  return (int)st->st_dev;\n}\n',
    )
    const stats3 = await indexSource(db, source)
    expect(stats3.added).toBe(0)
    expect(stats3.updated).toBe(1)
    expect(stats3.removed).toBe(0)
    expect(stats3.unchanged).toBe(2)

    const untouchedBefore = initialChunks.filter((c) => c.path !== 'exercises/main.c')
    const untouchedAfter = queryRows(
      db.prepare('SELECT id, path FROM chunks WHERE source_id = ? ORDER BY id').all('study'),
      (row) => ({ id: getNumber(row, 'id'), path: getString(row, 'path') }),
    ).filter((c) => c.path !== 'exercises/main.c')
    expect(untouchedAfter).toEqual(untouchedBefore)

    // Delete a file: removes its chunks and its FTS entries
    await unlink(join(dir, 'exercises', 'main.c'))
    const stats4 = await indexSource(db, source)
    expect(stats4.added).toBe(0)
    expect(stats4.updated).toBe(0)
    expect(stats4.removed).toBe(1)
    expect(stats4.unchanged).toBe(2)

    const remainingMain = db
      .prepare('SELECT id FROM chunks WHERE source_id = ? AND path = ?')
      .all('study', 'exercises/main.c')
    expect(remainingMain).toHaveLength(0)

    const ftsHits = db
      .prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"st_dev"')
    expect(ftsHits).toHaveLength(0)
  })

  it('indexes a git source including untracked non-ignored files', async () => {
    const repo = await tempDir('corvus-idx-git-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), '*.log\n')
    await writeFile(join(repo, 'notes.md'), '# Notes\nInodes store metadata like st_ino.\n')
    await writeFile(join(repo, 'debug.log'), 'ignored log output\n')
    await git(repo, 'add', '-A')
    await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init')

    await writeFile(join(repo, 'draft.md'), '# Draft\nUncommitted study note.\n')

    const db = makeDb()
    registerSourceRow(db, 'repo', 'git', repo)
    const source = await createGitSource('repo', repo)

    const stats = await indexSource(db, source)
    expect(stats.added).toBe(3) // .gitignore, notes.md, draft.md (debug.log excluded)
    expect(stats.removed).toBe(0)

    const paths = queryRows(
      db.prepare('SELECT DISTINCT path FROM chunks WHERE source_id = ? ORDER BY path').all('repo'),
      (row) => getString(row, 'path'),
    )
    expect(paths).toContain('notes.md')
    expect(paths).toContain('draft.md')
    expect(paths).not.toContain('debug.log')

    const statsAgain = await indexSource(db, source)
    expect(statsAgain.added).toBe(0)
    expect(statsAgain.updated).toBe(0)
    expect(statsAgain.unchanged).toBe(3)
  })

  it('supports indexPath and isIndexable on edited, deleted, binary, oversized, emptied, and newly ignored files', async () => {
    const dir = await tempDir('corvus-idx-path-')
    await writeFile(join(dir, 'doc.md'), '# First\nInitial content.\n')
    await writeFile(join(dir, 'bin.dat'), Buffer.from([0x00, 0x01, 0x02]))
    await writeFile(join(dir, 'big.txt'), 'a'.repeat(200))

    const db = makeDb()
    registerSourceRow(db, 'notes', 'folder', dir)

    const source = createFolderSource('notes', dir, { maxFileBytes: 100 })
    expect(await isIndexable(source, 'doc.md')).toBe(true)
    expect(await isIndexable(source, 'bin.dat')).toBe(false)
    expect(await isIndexable(source, 'big.txt')).toBe(false)
    expect(await isIndexable(source, 'missing.md')).toBe(false)

    // Add via indexPath
    expect(await indexPath(db, source, 'doc.md')).toBe('added')
    // Unchanged on repeat
    expect(await indexPath(db, source, 'doc.md')).toBe('unchanged')
    // Non-indexable files with no prior chunks -> unchanged
    expect(await indexPath(db, source, 'bin.dat')).toBe('unchanged')
    expect(await indexPath(db, source, 'big.txt')).toBe('unchanged')

    // Edit file -> updated
    await writeFile(join(dir, 'doc.md'), '# First\nEdited content with unique_marker.\n')
    expect(await indexPath(db, source, 'doc.md')).toBe('updated')
    const ftsAfterEdit = db
      .prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"unique_marker"')
    expect(ftsAfterEdit).toHaveLength(1)

    // Newly ignored by config glob -> removed
    const ignoringSource = createFolderSource('notes', dir, {
      maxFileBytes: 100,
      ignore: ['*.md'],
    })
    expect(await isIndexable(ignoringSource, 'doc.md')).toBe(false)
    expect(await indexPath(db, ignoringSource, 'doc.md')).toBe('removed')
    expect(await indexPath(db, ignoringSource, 'doc.md')).toBe('unchanged')

    const ftsAfterIgnore = db
      .prepare('SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?')
      .all('"unique_marker"')
    expect(ftsAfterIgnore).toHaveLength(0)

    // Re-add, then empty file -> removed
    expect(await indexPath(db, source, 'doc.md')).toBe('added')
    await writeFile(join(dir, 'doc.md'), '')
    expect(await indexPath(db, source, 'doc.md')).toBe('removed')
    expect(await indexPath(db, source, 'doc.md')).toBe('unchanged')

    // Re-add, then delete from disk -> removed
    await writeFile(join(dir, 'doc.md'), '# Back\nRestored text.\n')
    expect(await indexPath(db, source, 'doc.md')).toBe('added')
    await unlink(join(dir, 'doc.md'))
    expect(await isIndexable(source, 'doc.md')).toBe(false)
    expect(await indexPath(db, source, 'doc.md')).toBe('removed')
    expect(await indexPath(db, source, 'doc.md')).toBe('unchanged')
  })

  it('keeps gitignored files out of the index when the watcher reports them', async () => {
    const db = makeDb()
    const repo = await tempDir('corvus-index-gitignored-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), '.env\nbuild/\n')
    await writeFile(join(repo, 'main.c'), 'int main(void) { return 0; }\n')
    registerSourceRow(db, 'demo', 'git', repo)
    const source = await createGitSource('demo', repo)
    await indexSource(db, source)

    await writeFile(join(repo, '.env'), 'SECRET=zz9leak\n')
    await mkdir(join(repo, 'build'), { recursive: true })
    await writeFile(join(repo, 'build', 'live.txt'), 'zz9leak built\n')

    expect(await isIndexable(source, '.env')).toBe(false)
    expect(await isIndexable(source, 'build/live.txt')).toBe(false)
    expect(await indexPath(db, source, '.env')).toBe('unchanged')
    expect(await indexPath(db, source, 'build/live.txt')).toBe('unchanged')
    const paths = db.prepare('SELECT DISTINCT path FROM chunks WHERE source_id = ?').all('demo')
    expect(queryRows(paths, (r) => getString(r, 'path'))).toEqual(['.gitignore', 'main.c'])
  })
})

describe('chunker versioning', () => {
  it('re-chunks every file when stored versions come from an older chunker', async () => {
    const db = makeDb()
    const dir = await tempDir('corvus-chunker-version-')
    await writeFile(join(dir, 'a.md'), '# A\n\nalpha\n')
    await writeFile(join(dir, 'b.c'), 'int b(void) {\n  return 1;\n}\n')
    registerSourceRow(db, 'notes', 'folder', dir)
    const source = createFolderSource('notes', dir)

    await indexSource(db, source)
    const tagged = getString(db.prepare('SELECT version FROM chunks LIMIT 1').get(), 'version')
    expect(tagged).toMatch(/^c\d+\/sha256:/)

    db.prepare(
      "UPDATE chunks SET version = 'c0/' || substr(version, instr(version, '/') + 1)",
    ).run()
    const stats = await indexSource(db, source)
    expect(stats.updated).toBe(2)
    expect((await indexSource(db, source)).unchanged).toBe(2)
  })
})
