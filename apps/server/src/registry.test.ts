import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addSource, getSource, listSources, loadSource, removeSource } from './registry.ts'
import { openMemoryDb } from './store/index.ts'

function tempFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'corvus-registry-'))
  writeFileSync(join(dir, 'a.md'), '# A\n')
  return dir
}

describe('registry', () => {
  it('adds, lists, loads and removes a folder source with config', async () => {
    const db = openMemoryDb()
    const root = tempFolder()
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
    const root = tempFolder()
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
})
