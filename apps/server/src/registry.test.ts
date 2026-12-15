import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  addSource,
  deleteSource,
  getSource,
  listSources,
  loadSource,
  removeSource,
} from './registry.ts'
import { withSourceLock } from './source-lock.ts'
import { openMemoryDb } from './store/db.ts'

async function tempFolder(): Promise<string> {
  const dir = await tempDir('corvus-registry-')
  writeFileSync(join(dir, 'a.md'), '# A\n')
  return dir
}

describe('registry', () => {
  it('adds, lists, loads and removes a folder source with config', async () => {
    const db = openMemoryDb()
    const root = await tempFolder()
    const config = { ignore: ['drafts/**'], roles: [{ glob: '*.md', role: 'progress' as const }] }
    await addSource(db, {
      notebookId: 'default',
      id: 'notes',
      kind: 'folder',
      rootPath: root,
      config,
    })

    expect(listSources(db, 'default').map((s) => s.id)).toEqual(['notes'])
    expect(getSource(db, 'notes')?.config).toEqual(config)

    const source = await loadSource(db, 'notes')
    expect((await source.list()).map((e) => e.path)).toEqual(['a.md'])

    expect(removeSource(db, 'notes')).toBe(true)
    expect(getSource(db, 'notes')).toBeNull()
  })

  it('rejects bad ids, duplicates, and non-repo git roots', async () => {
    const db = openMemoryDb()
    const root = await tempFolder()
    await expect(
      addSource(db, { notebookId: 'default', id: 'Bad Id', kind: 'folder', rootPath: root }),
    ).rejects.toThrow(/Source id/)
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: root })
    await expect(
      addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: root }),
    ).rejects.toThrow(/already exists/)
    await expect(
      addSource(db, { notebookId: 'default', id: 'repo', kind: 'git', rootPath: root }),
    ).rejects.toThrow()
    expect(getSource(db, 'repo')).toBeNull()
  })

  it('fails loudly on an unknown source', async () => {
    await expect(loadSource(openMemoryDb(), 'nope')).rejects.toThrow(/Unknown source/)
  })

  it('waits for a running write to a book before deleting it', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-registry-'), 'books')
    const root = join(booksDir, 'bk')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'book.yaml'), 'title: B\n')
    await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
    const writing = Promise.withResolvers<void>()
    const write = withSourceLock(db, 'bk', () => writing.promise)
    const deleting = deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    await new Promise((r) => setImmediate(r))
    expect(getSource(db, 'bk')).not.toBeNull()
    expect(existsSync(root)).toBe(true)
    writing.resolve()
    await write
    await expect(deleting).resolves.toBe(true)
    expect(getSource(db, 'bk')).toBeNull()
    expect(existsSync(root)).toBe(false)
  })
})
