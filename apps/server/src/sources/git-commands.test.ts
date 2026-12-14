import { describe, expect, it } from 'vitest'
import { validateGitCommand } from './git-commands.ts'

describe('validateGitCommand', () => {
  it('classifies read-only commands as readOnly: true', () => {
    for (const [cmd, args] of [
      ['status', ['--short']],
      ['diff', ['HEAD~1', '--stat']],
      ['log', ['-n', '5', '--oneline']],
      ['show', ['HEAD:README.md']],
      ['blame', ['-L', '1,10', 'main.c']],
      ['rev-parse', ['--short', 'HEAD']],
      ['merge-base', ['main', 'HEAD']],
      ['ls-files', ['--others', '--exclude-standard']],
      ['shortlog', ['-sn']],
      ['branch', []],
      ['branch', ['-a', '-v']],
      ['branch', ['--list', 'feat/*']],
      ['branch', ['--show-current']],
      ['branch', ['--contains', 'HEAD']],
      ['tag', []],
      ['tag', ['-l', 'v1.*']],
      ['tag', ['-v', 'v1.0']],
      ['stash', ['list']],
      ['stash', ['show', '-p', 'stash@{0}']],
      ['reflog', []],
      ['reflog', ['show', '-n', '5']],
    ] as const) {
      expect(validateGitCommand(cmd, [...args])).toEqual({
        command: cmd,
        args: [...args],
        readOnly: true,
      })
    }
  })

  it('classifies write commands and mutating forms as readOnly: false', () => {
    for (const [cmd, args] of [
      ['add', ['src/main.c']],
      ['restore', ['--staged', 'src/main.c']],
      ['commit', ['-m', 'feat: add helper']],
      ['commit', ['-am', 'fix -f typo']],
      ['switch', ['-c', 'feature/test']],
      ['checkout', ['-b', 'feature/test']],
      ['reset', ['HEAD', 'src/main.c']],
      ['mv', ['a.c', 'b.c']],
      ['rm', ['old.c']],
      ['cherry-pick', ['abc1234']],
      ['revert', ['--no-edit', 'abc1234']],
      ['merge', ['--no-edit', 'feature/test']],
      ['branch', ['new-branch']],
      ['branch', ['-d', 'old-branch']],
      ['branch', ['-m', 'renamed']],
      ['tag', ['v1.0']],
      ['tag', ['-a', 'v1.0', '-m', 'release']],
      ['tag', ['-d', 'v1.0']],
      ['stash', []],
      ['stash', ['push', '-m', 'wip']],
      ['stash', ['push', '-u', '-m', 'all of it']],
      ['stash', ['-u']],
      ['stash', ['push', '--', '--all']],
      ['stash', ['pop']],
      ['stash', ['apply', 'stash@{0}']],
    ] as const) {
      expect(validateGitCommand(cmd, [...args])).toEqual({
        command: cmd,
        args: [...args],
        readOnly: false,
      })
    }
  })

  it('rejects remote, destructive, and unknown commands', () => {
    for (const cmd of [
      'push',
      'pull',
      'fetch',
      'clone',
      'remote',
      'clean',
      'rebase',
      'gc',
      'config',
      'init',
      'submodule',
      'worktree',
      'filter-branch',
      '-c',
      '',
    ]) {
      expect(() => validateGitCommand(cmd, [])).toThrow()
    }
  })

  it('rejects destructive, interactive, and repo-escaping flags', () => {
    const cases: [string, string[]][] = [
      ['diff', ['--no-index', '/etc/passwd', '/etc/hosts']],
      ['diff', ['--output=/tmp/out.patch']],
      ['diff', ['--output', '/tmp/out.patch']],
      ['diff', ['--ext-diff']],
      ['log', ['--output=/tmp/log.txt']],
      ['reset', ['--hard', 'HEAD~1']],
      ['branch', ['-D', 'old']],
      ['branch', ['-f', 'main']],
      ['switch', ['-f', 'main']],
      ['switch', ['-C', 'main']],
      ['checkout', ['-f', 'main']],
      ['checkout', ['-B', 'main']],
      ['add', ['-p']],
      ['add', ['-i']],
      ['add', ['-f', 'ignored.log']],
      ['commit', ['-F', '/etc/passwd']],
      ['commit', ['--file=/etc/passwd']],
      ['commit', ['-e', '-m', 'hi']],
      ['commit', ['-c', 'HEAD']],
      ['rm', ['-f', 'a.c']],
      ['mv', ['-f', 'a.c', 'b.c']],
      ['stash', ['drop']],
      ['stash', ['clear']],
      ['stash', ['--all']],
      ['stash', ['-a']],
      ['stash', ['-ua']],
      ['stash', ['push', '--all', '-m', 'wip']],
      ['stash', ['push', '-qa']],
      ['reflog', ['expire', '--all']],
      ['reflog', ['delete', 'HEAD@{0}']],
      ['status', ['a\0b']],
    ]

    for (const [cmd, args] of cases) {
      expect(() => validateGitCommand(cmd, args), `${cmd} ${args.join(' ')}`).toThrow()
    }
  })

  it('rejects flags that read files outside the repository', () => {
    const cases: [string, string[]][] = [
      ['blame', ['--contents=/home/me/.ssh/id_ed25519', 'README.md']],
      ['blame', ['--contents', '/etc/passwd', 'README.md']],
      ['blame', ['--ignore-revs-file=/etc/passwd', 'README.md']],
      ['blame', ['-S', '/etc/passwd', 'README.md']],
      ['blame', ['-wS/etc/passwd', 'README.md']],
      ['add', ['--pathspec-from-file=/etc/passwd']],
      ['restore', ['--pathspec-from-file', '/etc/passwd']],
      ['stash', ['push', '--pathspec-from-file=/etc/passwd']],
      ['merge', ['-F', '/etc/passwd', 'side']],
      ['merge', ['--file=/etc/passwd', 'side']],
    ]
    for (const [cmd, args] of cases) {
      expect(() => validateGitCommand(cmd, args), `${cmd} ${args.join(' ')}`).toThrow()
    }
    expect(validateGitCommand('blame', ['--ignore-rev', 'abc1234', 'README.md']).readOnly).toBe(
      true,
    )
    expect(validateGitCommand('log', ['-Sneedle', '--oneline']).readOnly).toBe(true)
  })

  it('reads an abbreviated long flag as the flag git takes it for', () => {
    const blocked: [string, string[]][] = [
      ['commit', ['--fil=/etc/passwd']],
      ['commit', ['--templ', '/etc/passwd']],
      ['reset', ['--har', 'HEAD~1']],
      ['diff', ['--no-inde', '/etc/passwd', '/etc/hosts']],
      ['diff', ['--outp=/tmp/out.patch']],
      ['blame', ['--conten=/etc/passwd', 'README.md']],
      ['add', ['--forc', 'ignored.log']],
      ['checkout', ['--forc', 'main']],
      ['tag', ['--fil=/etc/passwd', '-a', 'v1']],
      ['stash', ['push', '--al']],
      ['stash', ['--a']],
    ]
    for (const [cmd, args] of blocked) {
      expect(() => validateGitCommand(cmd, args), `${cmd} ${args.join(' ')}`).toThrow()
    }
    for (const [cmd, args] of [
      ['branch', ['--del', 'old']],
      ['branch', ['--mov', 'old', 'new']],
      ['tag', ['--del', 'v1']],
      ['tag', ['--annot', 'v1']],
    ] as const) {
      expect(validateGitCommand(cmd, [...args]).readOnly, `${cmd} ${args.join(' ')}`).toBe(false)
    }
    expect(validateGitCommand('branch', ['--cont', 'HEAD']).readOnly).toBe(true)
    expect(validateGitCommand('tag', ['--lis', 'v1.*']).readOnly).toBe(true)
  })

  it('allows flag-like filenames after --', () => {
    expect(validateGitCommand('diff', ['--', '--output', '-f'])).toEqual({
      command: 'diff',
      args: ['--', '--output', '-f'],
      readOnly: true,
    })
    expect(validateGitCommand('add', ['--', '-f.txt'])).toEqual({
      command: 'add',
      args: ['--', '-f.txt'],
      readOnly: false,
    })
  })
})
