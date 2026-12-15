import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createGitSource, parseGitStatusV2, readGitWorkingState } from './git.ts'

type Change = { path: string; status: string }

const byPath = (changes: readonly Change[]): Change[] =>
  [...changes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

async function oldView(repo: string) {
  const source = await createGitSource('repo', repo)
  const changes = await source.changesSince?.({ limit: 1 })
  return {
    head: changes?.head ?? null,
    branch: (await source.branch?.()) ?? null,
    uncommitted: byPath(changes?.uncommitted ?? []),
  }
}

async function newView(repo: string) {
  const state = await readGitWorkingState(repo)
  return { ...state, uncommitted: byPath(state.uncommitted) }
}

describe('readGitWorkingState', () => {
  it('reports what changesSince and branch report, from one git status', async () => {
    const repo = await tempDir('corvus-git-state-')
    await git(repo, 'init', '-b', 'study/notes')
    await mkdir(join(repo, 'ch 1'))
    for (const name of ['keep.md', 'edit both.md', 'staged.md', 'gone.md', 'unstaged gone.md']) {
      await writeFile(join(repo, name), `# ${name}\n`)
    }
    await writeFile(join(repo, 'ch 1', 'old name.md'), '# moved\n'.repeat(20))
    await writeFile(join(repo, 'clash.md'), 'base\n')
    await commitAll(repo, 'initial')

    await git(repo, 'checkout', '-b', 'side')
    await writeFile(join(repo, 'clash.md'), 'side\n')
    await commitAll(repo, 'side')
    await git(repo, 'checkout', 'study/notes')
    await writeFile(join(repo, 'clash.md'), 'main\n')
    await commitAll(repo, 'main')
    await git(repo, 'merge', 'side').catch(() => '')

    await writeFile(join(repo, 'staged.md'), '# staged change\n')
    await git(repo, 'add', 'staged.md')
    await writeFile(join(repo, 'edit both.md'), '# staged\n')
    await git(repo, 'add', 'edit both.md')
    await writeFile(join(repo, 'edit both.md'), '# and unstaged\n')
    await git(repo, 'mv', 'ch 1/old name.md', 'ch 1/new name.md')
    await git(repo, 'rm', '-q', 'gone.md')
    await rm(join(repo, 'unstaged gone.md'))
    await writeFile(join(repo, 'new file.md'), '# new\n')
    await mkdir(join(repo, 'drafts'))
    await writeFile(join(repo, 'drafts', 'a.md'), '# a\n')
    await writeFile(join(repo, 'added.md'), '# added\n')
    await git(repo, 'add', 'added.md')

    const expected = await oldView(repo)
    expect(expected.uncommitted.map((c) => c.status).sort()).toEqual(
      ['A ', 'D ', 'R ', 'M ', 'MM', ' D', 'UU', '??', '??'].sort(),
    )
    expect(await newView(repo)).toEqual(expected)
  })

  it('leaves the branch out on a detached HEAD', async () => {
    const repo = await tempDir('corvus-git-state-detached-')
    await git(repo, 'init')
    await writeFile(join(repo, 'a.md'), '# a\n')
    const first = await commitAll(repo, 'first')
    await writeFile(join(repo, 'a.md'), '# b\n')
    await commitAll(repo, 'second')
    await git(repo, 'checkout', '-q', first)

    expect(await newView(repo)).toEqual(await oldView(repo))
    expect(await readGitWorkingState(repo)).toEqual({ head: first, branch: null, uncommitted: [] })
  })

  it('names the branch of a repository with no commits yet', async () => {
    const repo = await tempDir('corvus-git-state-unborn-')
    await git(repo, 'init', '-b', 'main')
    await writeFile(join(repo, 'a.md'), '# a\n')

    expect(await readGitWorkingState(repo)).toEqual({
      head: null,
      branch: 'main',
      uncommitted: [{ path: 'a.md', status: '??' }],
    })
  })

  it('refuses a folder inside a working tree, as opening the source does', async () => {
    const repo = await tempDir('corvus-git-state-sub-')
    await git(repo, 'init')
    await mkdir(join(repo, 'sub'))
    await expect(readGitWorkingState(join(repo, 'sub'))).rejects.toThrow(/top level/)
  })
})

describe('parseGitStatusV2', () => {
  it('skips headers it does not use and lines it cannot read', () => {
    const raw = [
      '# branch.oid 0123abc',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +1 -0',
      '1 .M N... 100644 100644 100644 aaa bbb a file.md',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new.md',
      'old.md',
      '1 broken',
      '! ignored.log',
      '',
    ].join('\0')
    expect(parseGitStatusV2(raw)).toEqual({
      head: '0123abc',
      branch: 'main',
      uncommitted: [
        { path: 'a file.md', status: ' M' },
        { path: 'new.md', status: 'R ' },
        { path: 'ignored.log', status: '!!' },
      ],
    })
  })
})
