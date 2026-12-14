const CORVUS_REPO_URL = 'https://github.com/nverkhachoyan/corvus'

export type BuildCommit = {
  hash: string
  /** Committer date, ISO 8601. */
  date: string | null
  /** Uncommitted changes to tracked files; null where that can't be known (a source archive). */
  dirty: boolean | null
}

/** What the running server was started from. */
export type BuildDto = {
  version: string
  /** Null when Corvus isn't run from its own git checkout or a stamped source archive. */
  commit: BuildCommit | null
  startedAt: string
}

/** What the web app was built from, stamped into its bundle by Vite. */
export type WebBuild = {
  commit: BuildCommit | null
  builtAt: string
}

export function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

export function commitUrl(hash: string): string {
  return `${CORVUS_REPO_URL}/commit/${hash}`
}

/** `0.1.0 (abc1234 2026-12-14, local changes)`, or `0.1.0 (commit unknown)`. */
export function describeBuild(version: string, commit: BuildCommit | null): string {
  if (!commit) return `${version} (commit unknown)`
  const date = commit.date ? ` ${commit.date.slice(0, 10)}` : ''
  const dirty = commit.dirty ? ', local changes' : ''
  return `${version} (${shortHash(commit.hash)}${date}${dirty})`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseBuildCommit(value: unknown): BuildCommit | null {
  if (!isRecord(value) || typeof value.hash !== 'string' || !/^[0-9a-f]{40,64}$/.test(value.hash)) {
    return null
  }
  return {
    hash: value.hash,
    date: typeof value.date === 'string' ? value.date : null,
    dirty: typeof value.dirty === 'boolean' ? value.dirty : null,
  }
}

export function parseWebBuild(value: unknown): WebBuild | null {
  if (!isRecord(value) || typeof value.builtAt !== 'string') return null
  return { commit: parseBuildCommit(value.commit), builtAt: value.builtAt }
}
