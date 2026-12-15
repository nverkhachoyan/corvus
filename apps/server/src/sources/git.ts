import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { devNull } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { removeInside, writeInside } from './edits.ts'
import { comparePaths, isBinaryFile, isEnoent, maxBytesFor, readSourceFile } from './files.ts'
import { type ValidatedGitCommand, validateGitCommand } from './git-commands.ts'
import {
  DATABASE_FILE_NAMES,
  hasSkippedSegment,
  isIncluded,
  isInDataDir,
  notListedError,
  resolveInside,
} from './paths.ts'
import type {
  Changes,
  Commit,
  Entry,
  GitCommandResult,
  LineRange,
  Source,
  SourceConfig,
} from './types.ts'

const execFileAsync = promisify(execFile)

const GIT_MAX_BUFFER = 16 * 1024 * 1024
const GIT_COMMAND_TIMEOUT_MS = 15_000
const DEFAULT_COMMIT_LIMIT = 20
const RECORD_SEPARATOR = '\x1e'

type ExecFileError = Error & {
  code?: number | string
  stdout?: string
  stderr?: string
  killed?: boolean
}

function isExecFileError(err: unknown): err is ExecFileError {
  return err instanceof Error && 'code' in err
}

// Hooks and fsmonitor can run a script the agent is able to edit (husky's tracked .husky/,
// pre-commit's or lefthook's tracked config, a hooksPath inside the working tree).
const SAFE_CONFIG = ['-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false'] as const

// `git rev-parse --local-env-vars`: these would point git at another repository, index or config.
export const REPO_ENV_VARS = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
] as const

function gitEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra }
  for (const name of [...REPO_ENV_VARS, 'GIT_EXTERNAL_DIFF']) delete env[name]
  return env
}

const DIFF_COMMANDS: ReadonlySet<string> = new Set(['diff', 'log', 'show'])

function withoutExternalDiff(validated: ValidatedGitCommand): string[] {
  if (DIFF_COMMANDS.has(validated.command)) return ['--no-ext-diff', ...validated.args]
  if (validated.command === 'stash' && validated.args[0] === 'show') {
    return ['show', '--no-ext-diff', ...validated.args.slice(1)]
  }
  return validated.args
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...SAFE_CONFIG, ...args], {
    cwd,
    env: gitEnv({ GIT_OPTIONAL_LOCKS: '0' }),
    maxBuffer: GIT_MAX_BUFFER,
    encoding: 'utf8',
  })
  return stdout
}

async function tryResolveCommit(cwd: string, ref: string): Promise<string | null> {
  if (ref.length === 0 || ref.startsWith('-')) {
    return null
  }
  try {
    const out = await runGit(cwd, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])
    const sha = out.trim()
    return sha.length > 0 ? sha : null
  } catch (err) {
    if (isExecFileError(err) && typeof err.code === 'number') {
      return null
    }
    throw err
  }
}

async function isAncestor(
  cwd: string,
  ancestorSha: string,
  descendantSha: string,
): Promise<boolean> {
  try {
    await runGit(cwd, ['merge-base', '--is-ancestor', '--', ancestorSha, descendantSha])
    return true
  } catch (err) {
    if (isExecFileError(err) && typeof err.code === 'number') {
      return false
    }
    throw err
  }
}

function parseGitLog(raw: string): Commit[] {
  if (raw.length === 0) {
    return []
  }

  const tokens = raw.split('\0')
  const commits: Commit[] = []
  let i = 0

  while (i < tokens.length) {
    const header = tokens[i]
    if (header === undefined || header.length === 0) {
      i += 1
      continue
    }
    if (!header.startsWith(RECORD_SEPARATOR)) {
      throw new Error(`Unexpected git log token: ${JSON.stringify(header)}`)
    }

    const sha = header.slice(1)
    const date = tokens[i + 1]
    const subject = tokens[i + 2]
    if (date === undefined || subject === undefined) {
      throw new Error('Malformed git log commit header')
    }
    i += 3

    const files: Commit['files'] = []
    while (i < tokens.length) {
      const tok = tokens[i]
      if (tok === undefined || tok.length === 0 || tok.startsWith(RECORD_SEPARATOR)) {
        break
      }

      const line = tok.startsWith('\n') ? tok.slice(1) : tok
      const firstTab = line.indexOf('\t')
      const secondTab = firstTab === -1 ? -1 : line.indexOf('\t', firstTab + 1)
      if (firstTab === -1 || secondTab === -1) {
        throw new Error(`Malformed git numstat entry: ${JSON.stringify(tok)}`)
      }

      const addedStr = line.slice(0, firstTab)
      const deletedStr = line.slice(firstTab + 1, secondTab)
      const added = addedStr === '-' ? null : Number(addedStr)
      const deleted = deletedStr === '-' ? null : Number(deletedStr)
      let filePath = line.slice(secondTab + 1)

      if (filePath.length === 0) {
        const newPath = tokens[i + 2]
        if (newPath === undefined) {
          throw new Error('Malformed git numstat rename entry')
        }
        filePath = newPath
        i += 3
      } else {
        i += 1
      }

      files.push({ path: filePath, added, deleted })
    }

    commits.push({ sha, date, subject, files })
  }

  return commits
}

function parseGitStatus(raw: string): { path: string; status: string }[] {
  if (raw.length === 0) {
    return []
  }

  const tokens = raw.split('\0')
  const entries: { path: string; status: string }[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === undefined || token.length === 0) {
      continue
    }
    const status = token.slice(0, 2)
    const path = token.slice(3)
    entries.push({ path, status })

    const x = status[0]
    const y = status[1]
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      // In porcelain v1 -z mode, rename/copy entries are followed by the original path.
      i += 1
    }
  }

  return entries
}

export type GitWorkingState = {
  head: string | null
  branch: string | null
  uncommitted: { path: string; status: string }[]
}

const V2_FIELDS_BEFORE_PATH: Readonly<Record<string, number>> = { '1': 8, '2': 9, u: 10 }

function afterFields(line: string, count: number): string | null {
  let at = 0
  for (let i = 0; i < count; i++) {
    at = line.indexOf(' ', at) + 1
    if (at === 0) return null
  }
  return line.slice(at)
}

export function parseGitStatusV2(raw: string): GitWorkingState {
  const state: GitWorkingState = { head: null, branch: null, uncommitted: [] }
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === undefined || token.length === 0) continue
    const kind = token[0] ?? ''
    if (kind === '#') {
      const [, key, value = ''] = token.split(' ')
      if (key === 'branch.oid' && value !== '(initial)') state.head = value
      if (key === 'branch.head' && value !== '(detached)') state.branch = value
      continue
    }
    if (kind === '?' || kind === '!') {
      state.uncommitted.push({ path: token.slice(2), status: `${kind}${kind}` })
      continue
    }
    const fields = V2_FIELDS_BEFORE_PATH[kind]
    const path = fields === undefined ? null : afterFields(token, fields)
    if (path === null) continue
    state.uncommitted.push({ path, status: token.slice(2, 4).replaceAll('.', ' ') })
    // A rename or copy entry is followed by its original path.
    if (kind === '2') i += 1
  }
  return state
}

// The notebook status poll's view of a git source: one `git status` instead of opening the
// source and asking for its changes and branch (five processes, a `git log` among them).
export async function readGitWorkingState(root: string): Promise<GitWorkingState> {
  const realRoot = await realpath(root)
  const [topLevel, statusOut] = await Promise.all([
    runGit(realRoot, ['rev-parse', '--show-toplevel']),
    runGit(realRoot, ['status', '--porcelain=v2', '--branch', '-z']),
  ])
  if ((await realpath(topLevel.trim())) !== realRoot) {
    throw new Error(`Not the top level of a git working tree: ${root}`)
  }
  return parseGitStatusV2(statusOut)
}

// Only the index changes, so these stay allowed to untrack a data dir that was committed.
function onlyTouchesIndex(validated: ValidatedGitCommand): boolean {
  if (validated.command === 'reset') return true
  if (validated.command !== 'rm') return false
  const end = validated.args.indexOf('--')
  return (end === -1 ? validated.args : validated.args.slice(0, end)).includes('--cached')
}

async function dataDirsInside(realRoot: string, dataDirs: readonly string[]): Promise<string[]> {
  const inside: string[] = []
  for (const dir of dataDirs) {
    const real = await realpath(dir).catch(() => resolve(dir))
    const rel = relative(realRoot, real)
    if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) continue
    inside.push(rel.split(sep).join('/'))
  }
  return inside
}

function visibleDataDir(path: string, ownDirs: readonly string[]): string {
  const own = ownDirs.find((dir) => path === dir || path.startsWith(`${dir}/`))
  if (own !== undefined) return own
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '.' : path.slice(0, slash)
}

function versionOf(bytes: Buffer): string {
  const hex = createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex')
  return `git:${hex}`
}

export async function createGitSource(
  id: string,
  root: string,
  config: SourceConfig = {},
  options: { writable?: boolean; dataDirs?: readonly string[] } = {},
): Promise<Source> {
  const realRoot = await realpath(root)

  let topLevelRaw: string
  try {
    topLevelRaw = await runGit(realRoot, ['rev-parse', '--show-toplevel'])
  } catch (err) {
    throw new Error(`Not a git working tree: ${root}`, { cause: err })
  }

  const realTopLevel = await realpath(topLevelRaw.trim())
  if (realTopLevel !== realRoot) {
    throw new Error(
      `Git source root must be the top level of the working tree (${realTopLevel}), got ${realRoot}`,
    )
  }

  const maxFileBytes = maxBytesFor(config)

  // Cache listed paths to avoid per-file `git check-ignore`; ignored paths stay uncached.
  let listed = new Set<string>()

  // Git writes span the whole working tree, so a data dir git can see could be staged,
  // committed, stashed away or overwritten while the server holds its database open.
  async function assertDataDirsHidden(command: string): Promise<void> {
    const ownDirs = await dataDirsInside(realRoot, options.dataDirs ?? [])
    const out = await runGit(realRoot, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...DATABASE_FILE_NAMES.map((name) => `:(top,glob)**/${name}`),
      ...ownDirs.map((dir) => `:(top,literal)${dir}`),
    ])
    const visible = out.split('\0').filter((path) => path.length > 0)
    if (visible.length === 0) return
    const dirs = [...new Set(visible.map((path) => visibleDataDir(path, ownDirs)))].sort()
    const shown = dirs.map((dir) => (dir === '.' ? './' : `${dir}/`)).join(', ')
    throw new Error(
      `Refusing "git ${command}": Corvus's data directory (${shown}) is inside this repository ` +
        "and git can see it, so this could stage, commit, stash away or overwrite Corvus's live " +
        `database. Add ${shown} to .gitignore first; if it is already committed, also run ` +
        `"git rm -r --cached ${dirs.join(' ')}".`,
    )
  }

  async function isGitIgnored(relPath: string): Promise<boolean> {
    try {
      await runGit(realRoot, ['check-ignore', '-q', '--', relPath])
      return true
    } catch (err) {
      if (isExecFileError(err) && err.code === 1) return false
      throw err
    }
  }

  async function assertListed(relPath: string): Promise<void> {
    if (hasSkippedSegment(relPath) || !isIncluded(config, relPath)) {
      throw notListedError(relPath)
    }
    if (await isInDataDir(realRoot, relPath)) throw notListedError(relPath)
    if (listed.has(relPath)) return
    // Run path checks before check-ignore so `..` and escapes keep their own errors.
    await resolveInside(realRoot, relPath)
    if (await isGitIgnored(relPath)) {
      throw notListedError(relPath)
    }
    listed.add(relPath)
  }

  async function assertWritable(relPath: string): Promise<void> {
    if (
      hasSkippedSegment(relPath) ||
      !isIncluded(config, relPath) ||
      (await isInDataDir(realRoot, relPath))
    ) {
      throw new Error(`Not part of this source, so not editable: ${relPath}`)
    }
    if (await isGitIgnored(relPath)) {
      throw new Error(`Ignored by git, so not editable: ${relPath}`)
    }
  }

  const edits: Pick<Source, 'writeFile' | 'deleteFile'> = options.writable
    ? {
        async writeFile(relPath: string, text: string, expected: string | null): Promise<string> {
          await assertWritable(relPath)
          await writeInside(realRoot, relPath, text, maxFileBytes, expected)
          return versionOf(Buffer.from(text, 'utf8'))
        },
        async deleteFile(relPath: string, expected: string): Promise<void> {
          await assertWritable(relPath)
          await removeInside(realRoot, relPath, expected)
          listed.delete(relPath)
        },
      }
    : {}

  return {
    ...edits,
    id,
    kind: 'git',
    root: realRoot,
    config,

    async list(): Promise<Entry[]> {
      const stdout = await runGit(realRoot, [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
      ])

      const seen = new Set<string>()
      const entries: Entry[] = []
      const dataDirs = new Map<string, boolean>()

      for (const relPath of stdout.split('\0')) {
        if (relPath.length === 0 || seen.has(relPath)) {
          continue
        }
        seen.add(relPath)

        if (
          hasSkippedSegment(relPath) ||
          !isIncluded(config, relPath) ||
          (await isInDataDir(realRoot, relPath, dataDirs))
        ) {
          continue
        }

        const fullPath = join(realRoot, relPath)
        let info: Awaited<ReturnType<typeof lstat>>
        try {
          info = await lstat(fullPath)
        } catch (err) {
          if (isEnoent(err)) continue
          throw err
        }

        if (info.isSymbolicLink() || !info.isFile() || info.size > maxFileBytes) {
          continue
        }

        let binary: boolean
        try {
          binary = await isBinaryFile(fullPath, info.size)
        } catch (err) {
          if (isEnoent(err)) continue
          throw err
        }

        if (binary) {
          continue
        }

        entries.push({ path: relPath, size: info.size })
      }

      entries.sort(comparePaths)
      listed = new Set(entries.map((e) => e.path))
      return entries
    },

    async read(relPath: string, range?: LineRange): Promise<string> {
      await assertListed(relPath)
      return readSourceFile(realRoot, relPath, maxFileBytes, range)
    },

    async version(relPath: string): Promise<string> {
      await assertListed(relPath)
      const fullPath = await resolveInside(realRoot, relPath)
      return versionOf(await readFile(fullPath))
    },

    async latestAdditions(relPath: string): Promise<string[]> {
      await assertListed(relPath)
      const uncommitted = await runGit(realRoot, [
        'diff',
        '--no-ext-diff',
        'HEAD',
        '--unified=0',
        '--',
        relPath,
      ]).catch(() => '')
      const diff =
        uncommitted.trim() !== ''
          ? uncommitted
          : await runGit(realRoot, [
              'log',
              '-1',
              '-p',
              '--no-ext-diff',
              '--format=',
              '--unified=0',
              '--',
              relPath,
            ])
      return diff
        .split('\n')
        .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
        .map((line) => line.slice(1))
    },

    async branch(): Promise<string | null> {
      try {
        const out = await runGit(realRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])
        const trimmed = out.trim()
        if (trimmed === '' || trimmed === 'HEAD') {
          return null
        }
        return trimmed
      } catch {
        return null
      }
    },

    async git(command: string, args: readonly string[] = []): Promise<GitCommandResult> {
      const validated = validateGitCommand(command, args)
      if (!validated.readOnly && !options.writable) {
        throw new Error(
          `Cannot run "git ${validated.command}" on "${id}": editing is turned off for this source (read-only).`,
        )
      }

      if (!validated.readOnly && !onlyTouchesIndex(validated)) {
        await assertDataDirsHidden(validated.command)
      }

      const sanitize = (text: string): string => {
        let out = text.split(realRoot).join('.')
        if (root !== realRoot) {
          out = out.split(root).join('.')
        }
        return out
      }

      const env = gitEnv({
        GIT_TERMINAL_PROMPT: '0',
        GIT_EDITOR: 'true',
        GIT_PAGER: 'cat',
        ...(validated.readOnly ? { GIT_OPTIONAL_LOCKS: '0' } : {}),
      })

      try {
        const { stdout, stderr } = await execFileAsync(
          'git',
          [...SAFE_CONFIG, '--no-pager', validated.command, ...withoutExternalDiff(validated)],
          {
            cwd: realRoot,
            env,
            maxBuffer: GIT_MAX_BUFFER,
            timeout: GIT_COMMAND_TIMEOUT_MS,
            encoding: 'utf8',
          },
        )
        if (!validated.readOnly) {
          listed.clear()
        }
        return {
          stdout: sanitize(stdout),
          stderr: sanitize(stderr),
          readOnly: validated.readOnly,
        }
      } catch (err) {
        if (isExecFileError(err)) {
          if (err.killed) {
            throw new Error(
              `git ${validated.command} timed out after ${GIT_COMMAND_TIMEOUT_MS / 1000}s.`,
            )
          }
          const detail = [err.stderr?.trim(), err.stdout?.trim()].filter(Boolean).join('\n')
          throw new Error(sanitize(detail || err.message))
        }
        throw err
      }
    },

    async changesSince(opts: { sinceSha?: string; limit?: number } = {}): Promise<Changes> {
      const limit = opts.limit ?? DEFAULT_COMMIT_LIMIT
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new Error(`Invalid commit limit: ${limit}`)
      }

      const [head, statusOut] = await Promise.all([
        tryResolveCommit(realRoot, 'HEAD'),
        runGit(realRoot, ['status', '--porcelain=v1', '-z']),
      ])

      const uncommitted = parseGitStatus(statusOut)

      if (head === null) {
        return {
          head: null,
          commits: [],
          uncommitted,
          truncated: opts.sinceSha !== undefined,
        }
      }

      let truncated = false
      let rangeSpec = head

      if (opts.sinceSha !== undefined) {
        const resolvedSince = await tryResolveCommit(realRoot, opts.sinceSha)
        if (resolvedSince !== null && (await isAncestor(realRoot, resolvedSince, head))) {
          rangeSpec = `${resolvedSince}..${head}`
        } else {
          truncated = true
        }
      }

      const logOut = await runGit(realRoot, [
        'log',
        '-z',
        '--numstat',
        '--format=%x1e%H%x00%aI%x00%s',
        '-n',
        String(limit + 1),
        rangeSpec,
        '--',
      ])

      let commits = parseGitLog(logOut)
      if (commits.length > limit) {
        commits = commits.slice(0, limit)
        truncated = true
      }

      return {
        head,
        commits,
        uncommitted,
        truncated,
      }
    },
  }
}
