import { existsSync } from 'node:fs'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { indexSource } from './index/indexer.ts'
import { addSource, deleteSource, getSource, setSourceReadOnly } from './registry.ts'
import { addRemoteSource, pullRemoteSource, startRemotePulls } from './remotes.ts'
import { cloneRepo, reposDirFor } from './sources/remote.ts'
import { openMemoryDb } from './store/db.ts'

const DIRS = { uploadsDir: '', booksDir: '' }
const now = () => new Date('2026-12-15T09:00:00.000Z')

// The https check runs before anything clones, so a test registers a clone of a local repository.
async function clonedSource(id = 'ostep') {
  const origin = await tempDir('corvus-upstream-')
  await git(origin, 'init', '-q', '-b', 'main')
  await writeFile(join(origin, 'notes.md'), '# Notes\n\nInodes.\n', 'utf8')
  await commitAll(origin, 'First')
  const dataDir = await tempDir('corvus-data-')
  await writeFile(join(dataDir, 'corvus.db'), '', 'utf8')
  const reposDir = reposDirFor(dataDir)
  const root = await cloneRepo(reposDir, id, origin)
  const db = openMemoryDb()
  const source = await addSource(db, {
    id,
    notebookId: 'default',
    kind: 'git',
    rootPath: root,
    config: { readOnly: true, remote: { url: origin } },
  })
  await indexSource(db, source)
  return { db, origin, root, reposDir }
}

describe('cloned sources', () => {
  it('checks the address and the id before cloning anything', async () => {
    const db = openMemoryDb()
    const reposDir = reposDirFor(await tempDir('corvus-data-'))
    const add = (id: string, url: string) =>
      addRemoteSource(db, { id, notebookId: 'default', url, reposDir })
    await expect(add('ostep', 'http://github.com/someone/ostep.git')).rejects.toThrow(
      'Only https repository addresses can be cloned',
    )
    await expect(add('Bad Id', 'https://github.com/someone/ostep.git')).rejects.toThrow(
      'Source id must match',
    )
    const taken = await clonedSource('taken')
    await expect(
      addRemoteSource(taken.db, {
        id: 'taken',
        notebookId: 'default',
        url: 'https://github.com/someone/ostep.git',
        reposDir: taken.reposDir,
      }),
    ).rejects.toThrow('Source already exists: taken')
    expect(existsSync(reposDir)).toBe(false)
  })

  it('pulls new commits, re-indexes them and records when it pulled', async () => {
    const { db, origin } = await clonedSource()
    expect(await pullRemoteSource(db, 'ostep', { now })).toMatchObject({
      changed: false,
      index: null,
      pulledAt: '2026-12-15T09:00:00.000Z',
    })

    await writeFile(join(origin, 'ch2.md'), '# Chapter 2\n\nPipes.\n', 'utf8')
    const head = await commitAll(origin, 'Second')
    const result = await pullRemoteSource(db, 'ostep', { now })
    expect(result).toMatchObject({ changed: true, head, index: { added: 1, unchanged: 1 } })
    expect(getSource(db, 'ostep')?.config.remote).toEqual({
      url: origin,
      pulledAt: '2026-12-15T09:00:00.000Z',
    })
  })

  it('records a failed pull and clears it on the next good one', async () => {
    const { db, origin } = await clonedSource()
    await git(origin, 'commit', '--amend', '-q', '-m', 'Rewritten')
    await expect(pullRemoteSource(db, 'ostep')).rejects.toThrow(/^Could not pull ostep: /)
    expect(getSource(db, 'ostep')?.config.remote?.error).toBeTruthy()

    await git(origin, 'reset', '-q', '--hard', 'HEAD@{1}')
    await pullRemoteSource(db, 'ostep', { now })
    expect(getSource(db, 'ostep')?.config.remote?.error).toBeUndefined()
  })

  it('keeps a clone read-only and deletes it with the source', async () => {
    const { db, root, reposDir } = await clonedSource()
    expect(() => setSourceReadOnly(db, 'ostep', false)).toThrow("so the agent can't edit it")
    await expect(pullRemoteSource(db, 'missing')).rejects.toThrow('Unknown source: missing')

    expect(await deleteSource(db, 'ostep', DIRS)).toBe(true)
    expect(existsSync(root)).toBe(false)
    expect(await readdir(reposDir)).toEqual([])
  })

  it('refuses to pull a source Corvus did not clone', async () => {
    const dir = await tempDir('corvus-notes-')
    const db = openMemoryDb()
    await addSource(db, { id: 'notes', notebookId: 'default', kind: 'folder', rootPath: dir })
    await expect(pullRemoteSource(db, 'notes')).rejects.toThrow('nothing to pull')
  })

  it('pulls every clone on a schedule until closed', async () => {
    const { db, origin } = await clonedSource()
    await writeFile(join(origin, 'ch2.md'), '# Chapter 2\n', 'utf8')
    const head = await commitAll(origin, 'Second')
    const lines: string[] = []
    const pulls = startRemotePulls(db, { intervalMs: 20, log: (line) => lines.push(line) })
    await expect
      .poll(() => lines, { timeout: 10_000 })
      .toContain(`ostep: pulled ${head.slice(0, 7)}`)
    await pulls.close()
  })
})
