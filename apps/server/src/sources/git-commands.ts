export const GIT_READ_COMMANDS = [
  'status',
  'diff',
  'log',
  'show',
  'blame',
  'rev-parse',
  'merge-base',
  'ls-files',
  'shortlog',
] as const

export const GIT_WRITE_COMMANDS = [
  'add',
  'restore',
  'commit',
  'switch',
  'checkout',
  'reset',
  'mv',
  'rm',
  'cherry-pick',
  'revert',
  'merge',
] as const

export const GIT_MIXED_COMMANDS = ['branch', 'tag', 'stash', 'reflog'] as const

export const GIT_ALLOWED_COMMANDS = [
  ...GIT_READ_COMMANDS,
  ...GIT_MIXED_COMMANDS,
  ...GIT_WRITE_COMMANDS,
] as const

export type GitCommand = (typeof GIT_ALLOWED_COMMANDS)[number]

export type ValidatedGitCommand = {
  command: GitCommand
  args: string[]
  readOnly: boolean
}

const READ_SET: ReadonlySet<string> = new Set(GIT_READ_COMMANDS)
const WRITE_SET: ReadonlySet<string> = new Set(GIT_WRITE_COMMANDS)

/** Long flags blocked on every git command (arbitrary writes, repo escape, exec, interactive). */
const GLOBAL_FORBIDDEN_LONG_FLAGS: ReadonlySet<string> = new Set([
  '--output',
  '--no-index',
  '--ext-diff',
  '--exec',
  '--upload-pack',
  '--receive-pack',
  '--git-dir',
  '--work-tree',
  '--exec-path',
  '--interactive',
  '--patch',
])

type FlagRule = {
  long?: readonly string[]
  short?: readonly string[]
}

/** Per-command forbidden flags (destructive, interactive, or arbitrary file read). */
const COMMAND_FORBIDDEN_FLAGS: Partial<Record<GitCommand, FlagRule>> = {
  add: { long: ['--force', '--edit'], short: ['f', 'i', 'p', 'e'] },
  restore: { short: ['p'] },
  commit: {
    long: ['--edit', '--file', '--template', '--reedit-message'],
    short: ['i', 'p', 'e', 'F', 't', 'c'],
  },
  switch: {
    long: ['--force', '--discard-changes', '--force-create', '--orphan'],
    short: ['f', 'C'],
  },
  checkout: {
    long: ['--force', '--orphan'],
    short: ['f', 'B', 'p'],
  },
  reset: {
    long: ['--hard', '--merge', '--keep'],
    short: ['p'],
  },
  mv: { long: ['--force'], short: ['f'] },
  rm: { long: ['--force'], short: ['f'] },
  branch: {
    long: ['--force', '--edit-description'],
    short: ['f', 'D', 'M', 'C'],
  },
  tag: {
    long: ['--force', '--file', '--edit', '--sign', '--local-user'],
    short: ['f', 'F', 'e', 's', 'u'],
  },
  'cherry-pick': { long: ['--edit'], short: ['e'] },
  revert: { long: ['--edit'], short: ['e'] },
  merge: { long: ['--edit'], short: ['e'] },
}

/** Short options whose remaining characters in the same token are a value, not bundled flags. */
const VALUE_SHORT_FLAGS: ReadonlySet<string> = new Set([
  'm',
  'n',
  'S',
  'G',
  'L',
  'U',
  'O',
  'X',
  'b',
  'c',
  'u',
  'C',
  'M',
  'B',
])

const BRANCH_WRITE_LONG_FLAGS: ReadonlySet<string> = new Set([
  '--delete',
  '--move',
  '--copy',
  '--set-upstream-to',
  '--unset-upstream',
  '--create-reflog',
])

const BRANCH_WRITE_SHORT_FLAGS: ReadonlySet<string> = new Set(['d', 'm', 'c', 'u'])

const BRANCH_VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--contains',
  '--no-contains',
  '--merged',
  '--no-merged',
  '--points-at',
  '--sort',
  '--format',
  '--abbrev',
  '--color',
  '--column',
])

const TAG_WRITE_LONG_FLAGS: ReadonlySet<string> = new Set(['--annotate', '--message', '--delete'])
const TAG_WRITE_SHORT_FLAGS: ReadonlySet<string> = new Set(['a', 'm', 'd'])
const TAG_VALUE_FLAGS: ReadonlySet<string> = new Set([
  '-n',
  '--contains',
  '--no-contains',
  '--merged',
  '--no-merged',
  '--points-at',
  '--sort',
  '--format',
  '--color',
  '--column',
  '--cleanup',
])

const STASH_READ_SUBCOMMANDS: ReadonlySet<string> = new Set(['list', 'show'])
const STASH_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set(['push', 'pop', 'apply'])

const REFLOG_READ_SUBCOMMANDS: ReadonlySet<string> = new Set(['show', 'exists'])

function flagName(arg: string): string {
  const eq = arg.indexOf('=')
  return eq === -1 ? arg : arg.slice(0, eq)
}

/** Extract short option letters from a `-abc` token, stopping at any option that consumes the rest. */
function shortFlagLetters(arg: string): string[] {
  const letters: string[] = []
  for (let i = 1; i < arg.length; i++) {
    const ch = arg[i]
    if (ch === undefined) break
    letters.push(ch)
    if (VALUE_SHORT_FLAGS.has(ch)) break
  }
  return letters
}

function checkForbiddenFlags(command: GitCommand, args: readonly string[]): void {
  const rule = COMMAND_FORBIDDEN_FLAGS[command]
  const cmdLong = rule?.long ? new Set(rule.long) : null
  const cmdShort = rule?.short ? new Set(rule.short) : null

  for (const arg of args) {
    if (arg === '--') break
    if (arg.startsWith('--')) {
      const name = flagName(arg)
      if (GLOBAL_FORBIDDEN_LONG_FLAGS.has(name) || cmdLong?.has(name)) {
        throw new Error(`Flag "${name}" is not allowed with "git ${command}".`)
      }
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (const ch of shortFlagLetters(arg)) {
        if (cmdShort?.has(ch)) {
          throw new Error(`Flag "-${ch}" is not allowed with "git ${command}".`)
        }
      }
    }
  }
}

function isBranchReadOnly(args: readonly string[]): boolean {
  let listMode = false
  let expectValue = false
  let hasPositional = false

  for (const arg of args) {
    if (arg === '--') break
    if (expectValue) {
      expectValue = false
      continue
    }
    if (arg.startsWith('--')) {
      const name = flagName(arg)
      if (BRANCH_WRITE_LONG_FLAGS.has(name)) return false
      if (name === '--list') listMode = true
      if (BRANCH_VALUE_FLAGS.has(name) && !arg.includes('=')) {
        expectValue = true
      }
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (const ch of shortFlagLetters(arg)) {
        if (BRANCH_WRITE_SHORT_FLAGS.has(ch)) return false
        if (ch === 'l') listMode = true
      }
      continue
    }
    hasPositional = true
  }

  return !hasPositional || listMode
}

function isTagReadOnly(args: readonly string[]): boolean {
  let listOrVerify = false
  let expectValue = false
  let hasPositional = false

  for (const arg of args) {
    if (arg === '--') break
    if (expectValue) {
      expectValue = false
      continue
    }
    if (arg.startsWith('--')) {
      const name = flagName(arg)
      if (TAG_WRITE_LONG_FLAGS.has(name)) return false
      if (name === '--list' || name === '--verify') listOrVerify = true
      if (TAG_VALUE_FLAGS.has(name) && !arg.includes('=')) {
        expectValue = true
      }
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      if (arg === '-n') {
        listOrVerify = true
        expectValue = true
        continue
      }
      for (const ch of shortFlagLetters(arg)) {
        if (TAG_WRITE_SHORT_FLAGS.has(ch)) return false
        if (ch === 'l' || ch === 'v' || ch === 'n') listOrVerify = true
      }
      continue
    }
    hasPositional = true
  }

  return !hasPositional || listOrVerify
}

function classifyStash(args: readonly string[]): boolean {
  const first = args[0]
  if (first === undefined) {
    // Bare `git stash` is equivalent to `git stash push`.
    return false
  }
  if (first.startsWith('-')) {
    // Flags like `git stash -m "wip"` are shorthand for `git stash push ...`.
    return false
  }
  if (STASH_READ_SUBCOMMANDS.has(first)) return true
  if (STASH_WRITE_SUBCOMMANDS.has(first)) return false
  throw new Error(
    `Stash subcommand "${first}" is not allowed. Allowed: list, show, push, pop, apply.`,
  )
}

function classifyReflog(args: readonly string[]): boolean {
  const first = args[0]
  if (first === undefined || first.startsWith('-')) return true
  if (REFLOG_READ_SUBCOMMANDS.has(first)) return true
  throw new Error(`Reflog subcommand "${first}" is not allowed. Allowed: show, exists.`)
}

/**
 * Validates a git subcommand and argument array against Corvus's allowlist and determines whether
 * the invocation is read-only. Throws a descriptive error for disallowed commands or flags.
 */
export function validateGitCommand(
  rawCommand: string,
  rawArgs: readonly string[] = [],
): ValidatedGitCommand {
  const command = rawCommand.trim()
  if (command.length === 0) {
    throw new Error('Git command must not be empty.')
  }
  if (command.startsWith('-')) {
    throw new Error(`Git command must be a subcommand name, not a flag: "${command}".`)
  }
  for (const arg of rawArgs) {
    if (arg.includes('\0')) {
      throw new Error('Git arguments must not contain NUL bytes.')
    }
  }

  if (READ_SET.has(command)) {
    const cmd = command as GitCommand
    checkForbiddenFlags(cmd, rawArgs)
    return { command: cmd, args: [...rawArgs], readOnly: true }
  }

  if (WRITE_SET.has(command)) {
    const cmd = command as GitCommand
    checkForbiddenFlags(cmd, rawArgs)
    return { command: cmd, args: [...rawArgs], readOnly: false }
  }

  if (command === 'branch') {
    checkForbiddenFlags('branch', rawArgs)
    return { command: 'branch', args: [...rawArgs], readOnly: isBranchReadOnly(rawArgs) }
  }

  if (command === 'tag') {
    checkForbiddenFlags('tag', rawArgs)
    return { command: 'tag', args: [...rawArgs], readOnly: isTagReadOnly(rawArgs) }
  }

  if (command === 'stash') {
    checkForbiddenFlags('stash', rawArgs)
    return { command: 'stash', args: [...rawArgs], readOnly: classifyStash(rawArgs) }
  }

  if (command === 'reflog') {
    checkForbiddenFlags('reflog', rawArgs)
    return { command: 'reflog', args: [...rawArgs], readOnly: classifyReflog(rawArgs) }
  }

  throw new Error(
    `Git command "${command}" is not allowed. ` +
      `Read commands: ${GIT_READ_COMMANDS.join(', ')}, branch/tag/stash/reflog (read forms). ` +
      `Write commands (editable sources only): ${GIT_WRITE_COMMANDS.join(', ')}, branch/tag/stash (write forms).`,
  )
}
