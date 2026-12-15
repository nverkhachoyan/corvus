import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { devNull } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { REPO_ENV_VARS } from './git.ts'
import { leftoversIn } from './leftovers.ts'
import { isDataDirSync } from './paths.ts'

const execFileAsync = promisify(execFile)

const NETWORK_TIMEOUT_MS = 15 * 60_000
const LOCAL_TIMEOUT_MS = 15_000

// Public repositories only: no stored credential helper or askpass, and no prompt to wait on.
const NETWORK_CONFIG = [
  '-c',
  `core.hooksPath=${devNull}`,
  '-c',
  'core.fsmonitor=false',
  '-c',
  'credential.helper=',
  '-c',
  'core.askPass=',
] as const

export function reposDirFor(dataDir: string): string {
  return join(resolve(dataDir), 'repos')
}

export function checkRepoUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return { ok: false, error: `Not a URL: ${raw}` }
  }
  if (url.protocol !== 'https:') {
    return { ok: false, error: 'Only https repository addresses can be cloned' }
  }
  if (url.username !== '' || url.password !== '') {
    return {
      ok: false,
      error: 'Corvus clones public repositories only; leave the user name and password out',
    }
  }
  url.hash = ''
  return { ok: true, url: url.href }
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_OPTIONAL_LOCKS: '0',
  }
  for (const name of [...REPO_ENV_VARS, 'GIT_ASKPASS', 'SSH_ASKPASS']) delete env[name]
  return env
}

async function git(
  cwd: string,
  args: readonly string[],
  timeout: number,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', [...NETWORK_CONFIG, ...args], {
      cwd,
      env: gitEnv(),
      timeout,
      signal,
      encoding: 'utf8',
    })
    return stdout
  } catch (err) {
    const stderr =
      err instanceof Error && 'stderr' in err && typeof err.stderr === 'string' ? err.stderr : ''
    const reason = stderr.trim().split('\n').at(-1) ?? ''
    if (/terminal prompts disabled|could not read (Username|Password)/i.test(reason)) {
      throw new Error(
        'the repository is private or does not exist (Corvus clones public ones only)',
        {
          cause: err,
        },
      )
    }
    throw new Error(reason || (err instanceof Error ? err.message : String(err)), { cause: err })
  }
}

/** Clones `url` (checked with checkRepoUrl) into `<reposDir>/<id>` and returns that folder. */
export async function cloneRepo(reposDir: string, id: string, url: string): Promise<string> {
  const root = join(resolve(reposDir), id)
  await mkdir(reposDir, { recursive: true })
  await removeClone(root)
  const cloning = join(resolve(reposDir), `.cloning-${id}-${randomUUID()}`)
  try {
    await git(
      reposDir,
      ['clone', '--quiet', '--no-recurse-submodules', url, cloning],
      NETWORK_TIMEOUT_MS,
    )
    await rename(cloning, root)
  } catch (err) {
    await rm(cloning, { recursive: true, force: true })
    throw new Error(`Could not clone ${url}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return root
}

async function head(root: string): Promise<string | null> {
  try {
    return (await git(root, ['rev-parse', '--verify', 'HEAD'], LOCAL_TIMEOUT_MS)).trim()
  } catch {
    return null
  }
}

/** Fast-forwards a clone to the remote's default branch. */
export async function pullRepo(
  root: string,
  url: string,
  signal?: AbortSignal,
): Promise<{ changed: boolean; head: string | null }> {
  assertCloneRoot(root)
  const before = await head(root)
  await git(
    root,
    ['pull', '--quiet', '--ff-only', '--no-rebase', '--no-recurse-submodules', url],
    NETWORK_TIMEOUT_MS,
    signal,
  )
  const after = await head(root)
  return { changed: after !== before, head: after }
}

export async function removeClone(root: string): Promise<void> {
  assertCloneRoot(root)
  const resolved = resolve(root)
  const removing = join(dirname(resolved), `.removing-${basename(resolved)}-${randomUUID()}`)
  try {
    await rename(resolved, removing)
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return
    throw err
  }
  await rm(removing, { recursive: true, force: true })
}

const CLONE_LEFTOVERS = ['cloning', 'removing'] as const

/** Ids of cloned sources that a cut-off clone or delete left folders for. */
export async function cloneLeftoverIds(reposDir: string): Promise<string[]> {
  const ids = (await leftoversIn(resolve(reposDir), CLONE_LEFTOVERS)).map((l) => l.id)
  return [...new Set(ids)].sort()
}

/** Removes what a cut-off clone or delete of `id` left; the caller holds the source lock for `id`. */
export async function removeCloneLeftovers(reposDir: string, id: string): Promise<number> {
  const dir = resolve(reposDir)
  assertCloneRoot(join(dir, id))
  let removed = 0
  for (const leftover of await leftoversIn(dir, CLONE_LEFTOVERS)) {
    if (leftover.id !== id) continue
    await rm(join(dir, leftover.name), { recursive: true, force: true })
    removed++
  }
  return removed
}

function assertCloneRoot(root: string): void {
  const resolved = resolve(root)
  const reposDir = dirname(resolved)
  if (
    basename(reposDir) !== 'repos' ||
    !isDataDirSync(dirname(reposDir)) ||
    basename(resolved).startsWith('.')
  ) {
    throw new Error(`Not a folder Corvus cloned: ${root}`)
  }
}
