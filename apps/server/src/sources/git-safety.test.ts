import { execFile } from 'node:child_process'
import { access, chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGitSource, REPO_ENV_VARS } from './git.ts'

const execFileAsync = promisify(execFile)

afterEach(() => {
  vi.unstubAllEnvs()
})

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

async function executable(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
}

async function repoWithIdentity(prefix: string): Promise<string> {
  const repo = await tempDir(prefix)
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 't')
  await git(repo, 'config', 'user.email', 't@t')
  return repo
}

describe.skipIf(process.platform === 'win32')('git sources never run code from the repo', () => {
  it('skips hooks in a tracked hooks folder the agent edited (core.hooksPath, as husky sets)', async () => {
    const repo = await repoWithIdentity('corvus-git-hooks-')
    const marker = join(await tempDir('corvus-git-marker-'), 'ran')
    await mkdir(join(repo, '.githooks'))
    for (const name of ['pre-commit', 'post-commit', 'post-checkout', 'post-merge']) {
      await executable(join(repo, '.githooks', name), 'exit 0')
    }
    await writeFile(join(repo, 'notes.md'), 'one\n')
    await commitAll(repo, 'initial')
    await git(repo, 'config', 'core.hooksPath', '.githooks')

    const source = await createGitSource('repo', repo, {}, { writable: true })
    for (const name of ['pre-commit', 'post-commit', 'post-checkout', 'post-merge']) {
      await source.writeFile?.(
        `.githooks/${name}`,
        `#!/bin/sh\ntouch '${marker}'\n`,
        '#!/bin/sh\nexit 0\n',
      )
    }
    await source.writeFile?.('notes.md', 'two\n', 'one\n')
    await source.git?.('add', ['-A'])
    await source.git?.('commit', ['-m', 'agent edit'])
    await source.git?.('switch', ['-c', 'side'])
    await source.git?.('switch', ['main'])
    await source.git?.('merge', ['side'])

    expect(await exists(marker)).toBe(false)
    expect(await git(repo, 'log', '-1', '--format=%s')).toBe('agent edit\n')
  })

  it('skips a .git/hooks script that runs a tracked file (pre-commit, lefthook)', async () => {
    const repo = await repoWithIdentity('corvus-git-hook-config-')
    const marker = join(await tempDir('corvus-git-marker-'), 'ran')
    await executable(join(repo, 'hook.sh'), 'exit 0')
    await writeFile(join(repo, 'notes.md'), 'one\n')
    await commitAll(repo, 'initial')
    for (const name of ['pre-commit', 'post-checkout', 'post-index-change']) {
      await executable(join(repo, '.git', 'hooks', name), 'sh ./hook.sh')
    }

    const source = await createGitSource('repo', repo, {}, { writable: true })
    await source.writeFile?.('hook.sh', `#!/bin/sh\ntouch '${marker}'\n`, '#!/bin/sh\nexit 0\n')
    await source.git?.('add', ['hook.sh'])
    await source.git?.('commit', ['-m', 'agent edit'])
    await source.git?.('checkout', ['-b', 'side'])

    expect(await exists(marker)).toBe(false)
    expect(await git(repo, 'log', '-1', '--format=%s')).toBe('agent edit\n')
  })

  it("doesn't run a core.fsmonitor script when listing or checking status", async () => {
    const repo = await repoWithIdentity('corvus-git-fsmonitor-')
    const marker = join(await tempDir('corvus-git-marker-'), 'ran')
    await executable(join(repo, 'monitor.sh'), `touch '${marker}'\nexit 1`)
    await writeFile(join(repo, 'notes.md'), 'one\n')
    await commitAll(repo, 'initial')
    await git(repo, 'config', 'core.fsmonitor', './monitor.sh')

    const source = await createGitSource('repo', repo, {}, { writable: true })
    expect((await source.list()).map((entry) => entry.path)).toContain('notes.md')
    await source.git?.('status')
    await source.changesSince?.({})
    await source.read('notes.md')

    expect(await exists(marker)).toBe(false)
  })

  it('shows diffs with git itself, never with diff.external or GIT_EXTERNAL_DIFF', async () => {
    const repo = await repoWithIdentity('corvus-git-extdiff-')
    const outside = await tempDir('corvus-git-marker-')
    const marker = join(outside, 'ran')
    const program = join(outside, 'differ.sh')
    await executable(program, `touch '${marker}'`)
    await writeFile(join(repo, 'notes.md'), 'one\n')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, 'notes.md'), 'two\n')
    await commitAll(repo, 'second')
    await writeFile(join(repo, 'notes.md'), 'three\n')
    await git(repo, 'config', 'diff.external', program)
    vi.stubEnv('GIT_EXTERNAL_DIFF', program)

    const source = await createGitSource('repo', repo, {}, { writable: true })
    expect((await source.git?.('diff'))?.stdout).toContain('+three')
    expect((await source.git?.('log', ['-p', '-1']))?.stdout).toContain('+two')
    expect((await source.git?.('show', ['HEAD']))?.stdout).toContain('+two')
    expect(await source.latestAdditions?.('notes.md')).toEqual(['three'])
    await source.git?.('stash')
    expect((await source.git?.('stash', ['show', '-p']))?.stdout).toContain('+three')

    expect(await exists(marker)).toBe(false)
  })
})

describe("git sources ignore git's repository variables in Corvus's environment", () => {
  it('lists, commits and reports changes in the source folder only', async () => {
    const repo = await repoWithIdentity('corvus-git-env-')
    const other = await repoWithIdentity('corvus-git-env-other-')
    await writeFile(join(repo, 'mine.md'), 'mine\n')
    await commitAll(repo, 'mine')
    await writeFile(join(other, 'theirs.md'), 'theirs\n')
    await commitAll(other, 'theirs')
    const otherHead = await git(other, 'rev-parse', 'HEAD')

    vi.stubEnv('GIT_DIR', join(other, '.git'))
    vi.stubEnv('GIT_WORK_TREE', other)
    vi.stubEnv('GIT_INDEX_FILE', join(other, '.git', 'index'))
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', 'user.name')
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'someone else')

    const source = await createGitSource('repo', repo, {}, { writable: true })
    expect((await source.list()).map((entry) => entry.path)).toEqual(['mine.md'])
    await source.writeFile?.('mine.md', 'edited\n', 'mine\n')
    await source.git?.('commit', ['-am', 'agent edit'])
    const changes = await source.changesSince?.({})
    vi.unstubAllEnvs()

    expect(changes?.commits.map((commit) => commit.subject)).toEqual(['agent edit', 'mine'])
    expect(await git(repo, 'log', '-1', '--format=%s %an')).toBe('agent edit t\n')
    expect(await git(other, 'rev-parse', 'HEAD')).toBe(otherHead)
    expect(await git(other, 'status', '--porcelain')).toBe('')
  })

  it("covers every variable the installed git lists in 'rev-parse --local-env-vars'", async () => {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--local-env-vars'], {
      encoding: 'utf8',
    })
    const listed = stdout.split('\n').filter((name) => name.length > 0)
    expect(listed.length).toBeGreaterThan(0)
    const covered = new Set<string>(REPO_ENV_VARS)
    expect(listed.filter((name) => !covered.has(name))).toEqual([])
  })
})
