import { mkdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createGitSource } from './git.ts'

describe('createGitSource', () => {
  it('throws when root is a subdirectory of a git repo or not a git repo', async () => {
    const nonGit = await tempDir('corvus-nongit-')
    await expect(createGitSource('bad', nonGit)).rejects.toThrow()

    const repo = await tempDir('corvus-git-sub-')
    await git(repo, 'init')
    const sub = join(repo, 'subdir')
    await mkdir(sub, { recursive: true })

    await expect(createGitSource('sub', sub)).rejects.toThrow(/top level/i)
  })

  it('lists tracked and untracked non-ignored files while skipping ignored, deleted, binary, oversized, and symlinks', async () => {
    const repo = await tempDir('corvus-git-list-')
    await git(repo, 'init')

    await writeFile(join(repo, '.gitignore'), '*.log\nbuild/\n')
    await writeFile(join(repo, 'tracked.c'), 'int a = 1;\n')
    await writeFile(join(repo, 'deleted.c'), 'int b = 2;\n')
    await writeFile(join(repo, 'debug.log'), 'ignored log\n')
    await mkdir(join(repo, 'build'), { recursive: true })
    await writeFile(join(repo, 'build', 'out.txt'), 'ignored dir\n')
    await writeFile(join(repo, 'bin.o'), Buffer.from([0x7f, 0x45, 0x00, 0x01]))
    await writeFile(join(repo, 'big.txt'), 'x'.repeat(200))
    await symlink(join(repo, 'tracked.c'), join(repo, 'link.c'))
    await commitAll(repo, 'initial')

    await unlink(join(repo, 'deleted.c'))
    await writeFile(join(repo, 'untracked.md'), '# hello\n')

    const source = await createGitSource('sysprog', repo, { maxFileBytes: 100 })
    const entries = await source.list()
    const paths = entries.map((e) => e.path)

    expect(paths).toContain('tracked.c')
    expect(paths).toContain('untracked.md')
    expect(paths).toContain('.gitignore')
    expect(paths).not.toContain('debug.log')
    expect(paths).not.toContain('build/out.txt')
    expect(paths).not.toContain('deleted.c')
    expect(paths).not.toContain('bin.o')
    expect(paths).not.toContain('big.txt')
    expect(paths).not.toContain('link.c')
  })

  it('computes version matching git hash-object for a modified working-tree file', async () => {
    const repo = await tempDir('corvus-git-ver-')
    await git(repo, 'init')

    const filePath = join(repo, 'main.c')
    await writeFile(filePath, 'int main(void) { return 0; }\n')
    await commitAll(repo, 'initial')

    await writeFile(filePath, 'int main(void) { return 42; }\n// modified\n')

    const source = await createGitSource('sysprog', repo)
    const actual = await source.version('main.c')
    const expectedHash = (await git(repo, 'hash-object', 'main.c')).trim()

    expect(actual).toBe(`git:${expectedHash}`)
    expect(await source.read('main.c', { start: 1, end: 1 })).toBe('int main(void) { return 42; }')
  })

  it('handles a repo with zero commits without throwing', async () => {
    const repo = await tempDir('corvus-git-empty-')
    await git(repo, 'init')
    await writeFile(join(repo, 'draft.md'), 'hello\n')

    const source = await createGitSource('sysprog', repo)
    expect(source.changesSince).toBeDefined()
    const changes = await source.changesSince?.({})

    expect(changes).toEqual({
      head: null,
      commits: [],
      uncommitted: [{ path: 'draft.md', status: '??' }],
      truncated: false,
    })
  })

  it('reports current branch or null for detached/empty repo', async () => {
    const emptyRepo = await tempDir('corvus-git-branch-empty-')
    await git(emptyRepo, 'init')
    const emptySource = await createGitSource('empty', emptyRepo)
    expect(await emptySource.branch?.()).toBeNull()

    const repo = await tempDir('corvus-git-branch-')
    await git(repo, 'init')
    await git(repo, 'checkout', '-b', 'feature-test')
    await writeFile(join(repo, 'test.txt'), 'hello\n')
    await commitAll(repo, 'init')

    const source = await createGitSource('test', repo)
    expect(await source.branch?.()).toBe('feature-test')

    await git(repo, 'checkout', '--detach')
    expect(await source.branch?.()).toBeNull()
  })

  it('reports commits with numstat, special subjects, sinceSha, truncation, and uncommitted modifications/renames', async () => {
    const repo = await tempDir('corvus-git-changes-')
    await git(repo, 'init')

    await writeFile(join(repo, 'a.c'), 'line1\nline2\n')
    const sha1 = await commitAll(repo, 'first commit')

    await writeFile(join(repo, 'a.c'), 'line1\nline2\nline3\n')
    await writeFile(join(repo, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02]))
    const sha2 = await commitAll(repo, 'subject with | pipe,\ttab, and unicode 🚀 café')

    await writeFile(join(repo, 'b.c'), 'int x = 1;\n')
    const sha3 = await commitAll(repo, 'third commit')

    const source = await createGitSource('sysprog', repo)

    // Valid sinceSha returns only newer commits with accurate numstat
    const since1 = await source.changesSince?.({ sinceSha: sha1 })
    expect(since1?.head).toBe(sha3)
    expect(since1?.truncated).toBe(false)
    expect(since1?.commits).toHaveLength(2)
    expect(since1?.commits[0]).toMatchObject({
      sha: sha3,
      subject: 'third commit',
      files: [{ path: 'b.c', added: 1, deleted: 0 }],
    })
    expect(since1?.commits[1]).toMatchObject({
      sha: sha2,
      subject: 'subject with | pipe,\ttab, and unicode 🚀 café',
      files: [
        { path: 'a.c', added: 1, deleted: 0 },
        { path: 'blob.bin', added: null, deleted: null },
      ],
    })

    // sinceSha === head gives empty commits and truncated=false
    const sinceHead = await source.changesSince?.({ sinceSha: sha3 })
    expect(sinceHead?.commits).toEqual([])
    expect(sinceHead?.truncated).toBe(false)

    // Cap sets truncated=true
    const capped = await source.changesSince?.({ limit: 2 })
    expect(capped?.commits).toHaveLength(2)
    expect(capped?.truncated).toBe(true)

    // Unknown sinceSha falls back to latest commits with truncated=true
    const unknown = await source.changesSince?.({
      sinceSha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      limit: 2,
    })
    expect(unknown?.truncated).toBe(true)
    expect(unknown?.commits.map((c) => c.sha)).toEqual([sha3, sha2])

    // Commit containing a rename and an empty commit parses numstat cleanly
    await git(repo, 'mv', 'b.c', 'moved.c')
    const sha4 = await commitAll(repo, 'rename file')
    await git(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '--allow-empty',
      '-m',
      'empty',
    )
    const sha5 = (await git(repo, 'rev-parse', 'HEAD')).trim()

    const afterRename = await source.changesSince?.({ sinceSha: sha3 })
    expect(afterRename?.truncated).toBe(false)
    expect(afterRename?.commits).toHaveLength(2)
    expect(afterRename?.commits[0]).toMatchObject({ sha: sha5, subject: 'empty', files: [] })
    expect(afterRename?.commits[1]).toMatchObject({
      sha: sha4,
      subject: 'rename file',
      files: [{ path: 'moved.c', added: 0, deleted: 0 }],
    })

    // Non-ancestor sinceSha (from a diverged branch) gives truncated=true
    await git(repo, 'checkout', '-b', 'side', sha1)
    await writeFile(join(repo, 'side.c'), 'int side = 1;\n')
    const sideSha = await commitAll(repo, 'side branch commit')
    await git(repo, 'checkout', '-')

    const diverged = await source.changesSince?.({ sinceSha: sideSha, limit: 2 })
    expect(diverged?.truncated).toBe(true)
    expect(diverged?.commits.map((c) => c.sha)).toEqual([sha5, sha4])

    // Uncommitted modified file and staged rename
    await writeFile(join(repo, 'a.c'), 'modified\n')
    await git(repo, 'mv', 'moved.c', 'renamed.c')

    const withUncommitted = await source.changesSince?.({ sinceSha: sha5 })
    expect(withUncommitted?.uncommitted).toContainEqual({ path: 'a.c', status: ' M' })
    expect(withUncommitted?.uncommitted).toContainEqual({ path: 'renamed.c', status: 'R ' })
    expect(withUncommitted?.uncommitted.some((u) => u.path === 'moved.c')).toBe(false)
  })

  it('refuses to read or version files that list() leaves out: gitignored, under .git, outside include', async () => {
    const repo = await tempDir('corvus-git-unlisted-')
    await git(repo, 'init')
    await writeFile(join(repo, '.gitignore'), '.env\nbuild/\n*.log\n')
    await writeFile(join(repo, 'main.c'), 'int main(void) { return 0; }\n')
    await writeFile(join(repo, 'kept.log'), 'tracked despite the ignore rule\n')
    await git(repo, 'add', '-f', 'kept.log')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, '.env'), 'OPENAI_API_KEY=sk-test\n')
    await mkdir(join(repo, 'build'), { recursive: true })
    await writeFile(join(repo, 'build', 'out.txt'), 'built\n')

    const source = await createGitSource('demo', repo)
    for (const path of ['.env', 'build/out.txt', '.git/config', '.git/HEAD']) {
      await expect(source.read(path)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(source.version(path)).rejects.toMatchObject({ code: 'ENOENT' })
    }

    // Tracked files stay readable even when an ignore rule matches them, as list() shows them.
    expect(await source.read('kept.log')).toContain('tracked despite')
    expect(await source.read('main.c')).toContain('int main')

    // A file created after list() ran is readable once git says it isn't ignored.
    await source.list()
    await writeFile(join(repo, 'new.c'), 'int fresh;\n')
    expect(await source.read('new.c')).toBe('int fresh;\n')

    // Path checks still come first.
    await expect(source.read('../outside.c')).rejects.toThrow(/\.\./)

    const narrowed = await createGitSource('narrow', repo, {
      include: ['**/*.c'],
      ignore: ['main.c'],
    })
    await expect(narrowed.read('main.c')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(narrowed.read('kept.log')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await narrowed.read('new.c')).toBe('int fresh;\n')
  })

  it("leaves out a crashed edit's untracked .corvus-*.tmp file", async () => {
    const repo = await tempDir('corvus-git-edit-temp-')
    await git(repo, 'init')
    await writeFile(join(repo, 'main.c'), 'int main(void) { return 0; }\n')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, '.corvus-0123456789ab.tmp'), 'int main(void) { return 1; }\n')

    const source = await createGitSource('demo', repo, {}, { writable: true })
    expect((await source.list()).map((e) => e.path)).toEqual(['main.c'])
    await expect(source.read('.corvus-0123456789ab.tmp')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(
      source.deleteFile?.('.corvus-0123456789ab.tmp', 'int main(void) { return 1; }\n'),
    ).rejects.toThrow(/not editable/)
  })

  it('runs read-only git commands on read-only sources and blocks write commands', async () => {
    const repo = await tempDir('corvus-git-ro-')
    await git(repo, 'init')
    await writeFile(join(repo, 'a.c'), 'int a = 1;\n')
    await commitAll(repo, 'initial')
    await writeFile(join(repo, 'a.c'), 'int a = 2;\n')

    const ro = await createGitSource('ro', repo, { readOnly: true }, { writable: false })
    const status = await ro.git?.('status', ['--short'])
    expect(status?.readOnly).toBe(true)
    expect(status?.stdout).toContain('M a.c')

    const diff = await ro.git?.('diff')
    expect(diff?.stdout).toContain('-int a = 1;')
    expect(diff?.stdout).toContain('+int a = 2;')

    const branches = await ro.git?.('branch')
    expect(branches?.readOnly).toBe(true)

    await expect(ro.git?.('add', ['a.c'])).rejects.toThrow(/read-only/i)
    await expect(ro.git?.('branch', ['new-branch'])).rejects.toThrow(/read-only/i)
    await expect(ro.git?.('stash', ['push'])).rejects.toThrow(/read-only/i)
    await expect(ro.git?.('push')).rejects.toThrow(/not allowed/i)
  })

  it('runs write git commands on writable sources and sanitizes repo root from errors', async () => {
    const repo = await tempDir('corvus-git-rw-')
    await git(repo, 'init')
    await git(repo, 'config', 'user.name', 'Test User')
    await git(repo, 'config', 'user.email', 'test@example.com')
    await writeFile(join(repo, 'a.c'), 'int a = 1;\n')
    await commitAll(repo, 'initial')

    const rw = await createGitSource('rw', repo, {}, { writable: true })

    await writeFile(join(repo, 'b.c'), 'int b = 2;\n')
    const added = await rw.git?.('add', ['b.c'])
    expect(added?.readOnly).toBe(false)

    const committed = await rw.git?.('commit', ['-m', 'add b.c'])
    expect(committed?.stdout).toContain('add b.c')

    const log = await rw.git?.('log', ['-n', '2', '--oneline'])
    expect(log?.stdout).toContain('add b.c')
    expect(log?.stdout).toContain('initial')

    const switched = await rw.git?.('switch', ['-c', 'study-branch'])
    expect(switched?.readOnly).toBe(false)
    expect(await rw.branch?.()).toBe('study-branch')

    // Path outside repo fails and does not leak absolute temp path.
    try {
      await rw.git?.('add', ['../outside.c'])
      expect.unreachable('should have thrown')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      expect(msg).not.toContain(repo)
    }
  })
})
