import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ARCHIVAL_FILE, readBuildCommit } from '@corvus/shared/build-info'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readServerBuild } from './build.ts'
import { createTestApp } from './http/app.fixtures.ts'

const execFileAsync = promisify(execFile)

async function checkout(): Promise<{ dir: string; hash: string }> {
  const dir = await tempDir('corvus-build-')
  await git(dir, 'init', '-q')
  await writeFile(join(dir, 'package.json'), '{"version":"1.2.3"}\n')
  await writeFile(join(dir, ARCHIVAL_FILE), 'commit: $Format:%H$\ndate: $Format:%cI$\n')
  await writeFile(join(dir, '.gitattributes'), `${ARCHIVAL_FILE} export-subst\n`)
  return { dir, hash: await commitAll(dir, 'init') }
}

describe('readBuildCommit', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('reports the commit, its date and a clean tree', async () => {
    const { dir, hash } = await checkout()
    const commit = await readBuildCommit(dir)
    expect(commit).toEqual({ hash, date: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), dirty: false })
  })

  it('counts changes to tracked files as local changes, but not untracked files', async () => {
    const { dir } = await checkout()
    await writeFile(join(dir, 'notes.txt'), 'untracked\n')
    expect((await readBuildCommit(dir))?.dirty).toBe(false)
    await writeFile(join(dir, 'package.json'), '{"version":"9.9.9"}\n')
    expect((await readBuildCommit(dir))?.dirty).toBe(true)
  })

  it('never reports the commit of a repository Corvus merely sits inside', async () => {
    const { dir } = await checkout()
    const nested = join(dir, 'vendor', 'corvus')
    await mkdir(nested, { recursive: true })
    expect(await readBuildCommit(nested)).toBeNull()
  })

  it('reports unknown outside git, and ignores an unsubstituted archive stamp', async () => {
    const dir = await tempDir('corvus-build-plain-')
    expect(await readBuildCommit(dir)).toBeNull()
    await writeFile(join(dir, ARCHIVAL_FILE), 'commit: $Format:%H$\ndate: $Format:%cI$\n')
    expect(await readBuildCommit(dir)).toBeNull()
  })

  it('reads the commit `git archive` stamps into a source archive', async () => {
    const { dir, hash } = await checkout()
    const out = await tempDir('corvus-build-archive-')
    const tar = join(out, 'src.tar')
    await git(dir, 'archive', '-o', tar, 'HEAD')
    await execFileAsync('tar', ['-xf', tar, '-C', out])
    expect(await readFile(join(out, ARCHIVAL_FILE), 'utf8')).toContain(hash)
    expect(await readBuildCommit(out)).toEqual({ hash, date: expect.any(String), dirty: null })
  })

  it('ignores GIT_DIR and GIT_WORK_TREE from the environment', async () => {
    const { dir, hash } = await checkout()
    const other = await checkout()
    vi.stubEnv('GIT_DIR', join(other.dir, '.git'))
    vi.stubEnv('GIT_WORK_TREE', other.dir)
    expect((await readBuildCommit(dir))?.hash).toBe(hash)
  })
})

describe('GET /api/build', () => {
  it('serves what the server read at startup', async () => {
    const { dir, hash } = await checkout()
    const { db, app } = createTestApp({ build: readServerBuild(dir) })
    const res = await app.request('/api/build')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      version: '1.2.3',
      commit: { hash, date: expect.any(String), dirty: false },
      startedAt: expect.any(String),
    })
    db.close()
  })
})
