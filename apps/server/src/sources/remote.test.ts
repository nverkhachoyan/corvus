import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { checkRepoUrl, cloneRepo, pullRepo, removeClone, reposDirFor } from './remote.ts'

async function upstream(): Promise<string> {
  const dir = await tempDir('corvus-upstream-')
  await git(dir, 'init', '-q', '-b', 'main')
  await writeFile(join(dir, 'notes.md'), '# Notes\n', 'utf8')
  await commitAll(dir, 'First')
  return dir
}

async function dataDir(): Promise<string> {
  const dir = await tempDir('corvus-data-')
  await writeFile(join(dir, 'corvus.db'), '', 'utf8')
  return dir
}

describe('cloned repositories', () => {
  it('accepts public https addresses only', () => {
    expect(checkRepoUrl(' https://github.com/someone/ostep.git#readme ')).toEqual({
      ok: true,
      url: 'https://github.com/someone/ostep.git',
    })
    expect(checkRepoUrl('http://github.com/someone/ostep.git')).toEqual({
      ok: false,
      error: 'Only https repository addresses can be cloned',
    })
    expect(checkRepoUrl('git@github.com:someone/ostep.git').ok).toBe(false)
    expect(checkRepoUrl('ext::sh -c touch% /tmp/x').ok).toBe(false)
    expect(checkRepoUrl('https://me:token@github.com/someone/ostep.git').ok).toBe(false)
    expect(checkRepoUrl('/srv/ostep').ok).toBe(false)
  })

  it('clones into the repos folder, fast-forwards on pull and removes the clone', async () => {
    const origin = await upstream()
    const reposDir = reposDirFor(await dataDir())
    const root = await cloneRepo(reposDir, 'ostep', origin)
    expect(root).toBe(join(reposDir, 'ostep'))
    expect(await readFile(join(root, 'notes.md'), 'utf8')).toBe('# Notes\n')

    expect(await pullRepo(root, origin)).toEqual({
      changed: false,
      head: (await git(origin, 'rev-parse', 'HEAD')).trim(),
    })

    await writeFile(join(origin, 'ch2.md'), '# Chapter 2\n', 'utf8')
    const second = await commitAll(origin, 'Second')
    expect(await pullRepo(root, origin)).toEqual({ changed: true, head: second })
    expect(existsSync(join(root, 'ch2.md'))).toBe(true)

    await removeClone(root)
    expect(await readdir(reposDir)).toEqual([])
  })

  it('leaves nothing behind when a clone fails, and refuses to pull or remove other folders', async () => {
    const reposDir = reposDirFor(await dataDir())
    const missing = join(await tempDir('corvus-missing-'), 'nope')
    await expect(cloneRepo(reposDir, 'gone', missing)).rejects.toThrow(/^Could not clone /)
    expect(await readdir(reposDir)).toEqual([])

    const elsewhere = await upstream()
    await expect(pullRepo(elsewhere, elsewhere)).rejects.toThrow('Not a folder Corvus cloned')
    await expect(removeClone(elsewhere)).rejects.toThrow('Not a folder Corvus cloned')
    expect(existsSync(join(elsewhere, 'notes.md'))).toBe(true)
  })

  it('refuses to fast-forward over a rewritten history and keeps the clone as it was', async () => {
    const origin = await upstream()
    const root = await cloneRepo(reposDirFor(await dataDir()), 'ostep', origin)
    await git(origin, 'commit', '--amend', '-q', '-m', 'Rewritten')
    await expect(pullRepo(root, origin)).rejects.toThrow()
    expect(await readFile(join(root, 'notes.md'), 'utf8')).toBe('# Notes\n')
  })
})
