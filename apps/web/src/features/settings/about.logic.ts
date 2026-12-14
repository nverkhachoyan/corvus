import { type BuildDto, commitUrl, shortHash, type WebBuild } from '@corvus/shared/build'

export type CommitView = {
  hash: string
  short: string
  url: string
  date: string | null
  dirty: boolean | null
}

/** A note when this page's bundle was built from another commit than the server runs. */
export function staleWebNote(server: BuildDto | undefined, web: WebBuild | null): string | null {
  const serverHash = server?.commit?.hash
  const webHash = web?.commit?.hash
  if (!serverHash || !webHash || serverHash === webHash) return null
  return `This page was built from ${shortHash(webHash)}, but the server runs ${shortHash(serverHash)}. Run pnpm build, then reload.`
}

export function commitView(build: BuildDto | undefined): CommitView | null {
  const commit = build?.commit
  if (!commit) return null
  return {
    hash: commit.hash,
    short: shortHash(commit.hash),
    url: commitUrl(commit.hash),
    date: commit.date,
    dirty: commit.dirty,
  }
}

export function formatCommitDate(iso: string, locale?: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
}
