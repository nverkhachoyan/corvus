import { execFile } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { devNull } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { BuildCommit } from './build.ts'

const execFileAsync = promisify(execFile)

/** Substituted by `git archive` (`export-subst` in .gitattributes), as in GitHub's source archives. */
export const ARCHIVAL_FILE = '.git-archival.txt'

async function git(cwd: string, args: string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { GIT_OPTIONAL_LOCKS: '0' }
  // GIT_DIR, GIT_WORK_TREE and the like would make git describe some other repository.
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.startsWith('GIT_')) env[name] = value
  }
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${devNull}`, ...args],
    { cwd, env, encoding: 'utf8', timeout: 5000 },
  )
  return stdout
}

async function fromGit(rootDir: string): Promise<BuildCommit | null> {
  try {
    const top = (await git(rootDir, ['rev-parse', '--show-toplevel'])).trim()
    // Corvus copied into some other repository must not report that repository's commit.
    if ((await realpath(top)) !== (await realpath(rootDir))) return null
  } catch {
    return null
  }
  let hash: string
  let date: string
  try {
    const [h = '', d = ''] = (await git(rootDir, ['log', '-1', '--format=%H%x00%cI']))
      .trim()
      .split('\0')
    hash = h
    date = d
  } catch {
    return null
  }
  if (!/^[0-9a-f]{40,64}$/.test(hash)) return null
  let dirty: boolean | null
  try {
    dirty = (await git(rootDir, ['status', '--porcelain', '--untracked-files=no'])).trim() !== ''
  } catch {
    dirty = null
  }
  return { hash, date: date || null, dirty }
}

async function fromArchive(rootDir: string): Promise<BuildCommit | null> {
  let text: string
  try {
    text = await readFile(join(rootDir, ARCHIVAL_FILE), 'utf8')
  } catch {
    return null
  }
  const match = /^commit: ([0-9a-f]{40,64})\ndate: (\S+)$/m.exec(text.trim())
  if (!match?.[1]) return null
  return { hash: match[1], date: match[2] ?? null, dirty: null }
}

/** The commit `rootDir` (a Corvus checkout or source archive) holds, or null when it can't be told. */
export async function readBuildCommit(rootDir: string): Promise<BuildCommit | null> {
  return (await fromGit(rootDir)) ?? (await fromArchive(rootDir))
}

export async function readPackageVersion(rootDir: string): Promise<string> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8'))
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof parsed.version === 'string'
    ) {
      return parsed.version
    }
  } catch {}
  return '0.0.0'
}
