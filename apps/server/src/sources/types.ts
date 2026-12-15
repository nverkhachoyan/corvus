export type Role = 'reference' | 'work' | 'progress'

export type LineRange = { start: number; end: number } // 1-based, inclusive

export type Ref = { sourceId: string; path: string; range?: LineRange; block?: string }

export type Entry = { path: string; size: number } // path relative to root, '/' separators

export type SourceConfig = {
  include?: string[]
  ignore?: string[]
  maxFileBytes?: number
  roles?: { glob: string; role: Role }[] // first match wins; default 'work'
  readOnly?: boolean
  /** A clone Corvus made of a public https repository, and how its last pull went. */
  remote?: { url: string; pulledAt?: string; error?: string }
}

export type Commit = {
  sha: string
  date: string
  subject: string
  files: { path: string; added: number | null; deleted: number | null }[]
}

export type Changes = {
  head: string | null
  commits: Commit[]
  uncommitted: { path: string; status: string }[]
  truncated: boolean
}

export type GitCommandResult = {
  stdout: string
  stderr: string
  readOnly: boolean
}

export interface Source {
  readonly id: string
  readonly kind: 'git' | 'folder' | 'file' | 'book'
  readonly root: string
  readonly config: SourceConfig
  list(): Promise<Entry[]>
  read(path: string, range?: LineRange): Promise<string>
  version(path: string): Promise<string>
  changesSince?(opts: { sinceSha?: string; limit?: number }): Promise<Changes>
  /** Uncommitted additions, else additions from the file's last commit. */
  latestAdditions?(path: string): Promise<string[]>
  branch?(): Promise<string | null>
  /** Git sources only: runs an allowlisted subcommand (writes require `!config.readOnly`). */
  git?(command: string, args?: readonly string[]): Promise<GitCommandResult>
  /**
   * Editable git/folder sources only; path must be one `list()` could return. Refuses with
   * SourceChangedError unless the file still holds `expected` (null: doesn't exist); returns the
   * version of the written text.
   */
  writeFile?(path: string, text: string, expected: string | null): Promise<string>
  deleteFile?(path: string, expected: string): Promise<void>
}
