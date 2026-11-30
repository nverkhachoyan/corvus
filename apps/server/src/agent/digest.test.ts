import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/index.ts'
import { buildDigest } from './digest.ts'

const run = promisify(execFile)
const dirs: string[] = []

afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
  })
  return stdout.trim()
}

async function repo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'corvus-digest-'))
  dirs.push(dir)
  await git(dir, 'init', '-q')
  return dir
}

describe('buildDigest', () => {
  it('lists commits, uncommitted files and recent additions to progress files', async () => {
    const dir = await repo()
    await writeFile(
      join(dir, 'WORKBENCH.md'),
      '# Workbench\n\nold line\ncheckpoint: chapter 6 next\n',
    )
    await writeFile(join(dir, 'main.c'), 'int main(void) { return 0; }\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'start chapter 6')
    await writeFile(join(dir, 'notes.md'), '# draft\n')

    const db = openMemoryDb()
    await addSource(db, {
      notebookId: 'default',
      id: 'study',
      kind: 'git',
      rootPath: dir,
      config: { roles: [{ glob: '**/WORKBENCH.md', role: 'progress' }] },
    })
    const digest = await buildDigest(db, 'default', (id) => loadSource(db, id), {
      progressTailLines: 2,
    })

    expect(digest.text).toContain('## study (git, HEAD ')
    expect(digest.text).toContain('start chapter 6 (WORKBENCH.md, main.c)')
    expect(digest.text).toContain('?? notes.md')
    expect(digest.text).toContain('### Latest additions to study:WORKBENCH.md')
    expect(digest.text).toContain('WORKBENCH.md\n# Workbench\n\n(+2 more added lines)')
    expect(digest.heads.study).toBe(await git(dir, 'rev-parse', 'HEAD'))
  })

  it('prefers uncommitted additions to a progress file over its last commit', async () => {
    const dir = await repo()
    await writeFile(join(dir, 'WORKBENCH.md'), '# Workbench\n\nfirst checkpoint\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'workbench')
    await writeFile(join(dir, 'WORKBENCH.md'), '# Workbench\n\nfirst checkpoint\nnew checkpoint\n')

    const db = openMemoryDb()
    await addSource(db, {
      notebookId: 'default',
      id: 'study',
      kind: 'git',
      rootPath: dir,
      config: { roles: [{ glob: '**/WORKBENCH.md', role: 'progress' }] },
    })
    const digest = await buildDigest(db, 'default', (id) => loadSource(db, id))
    expect(digest.text).toContain('### Latest additions to study:WORKBENCH.md\nnew checkpoint')
    expect(digest.text).not.toContain('\nfirst checkpoint')
  })

  it('reports only commits after lastSeen', async () => {
    const dir = await repo()
    await writeFile(join(dir, 'a.md'), 'a\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'first')
    const first = await git(dir, 'rev-parse', 'HEAD')
    await writeFile(join(dir, 'b.md'), 'b\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'second')

    const db = openMemoryDb()
    await addSource(db, { notebookId: 'default', id: 'study', kind: 'git', rootPath: dir })
    const load = (id: string) => loadSource(db, id)

    const fresh = await buildDigest(db, 'default', load, { lastSeen: { study: first } })
    expect(fresh.text).toContain('Commits since the last chat:')
    expect(fresh.text).toContain('second')
    expect(fresh.text).not.toContain('first')

    const none = await buildDigest(db, 'default', load, { lastSeen: fresh.heads })
    expect(none.text).toContain('No new commits since the last chat.')
    expect(none.text).toContain('Working tree is clean.')
  })

  it('handles no sources', async () => {
    const db = openMemoryDb()
    const digest = await buildDigest(db, 'default', (id) => loadSource(db, id), {
      now: new Date(2026, 10, 27, 9),
    })
    expect(digest.text).toBe('Today is Friday 2026-11-27. No sources are registered yet.')
  })
})
