export type Role = 'reference' | 'work' | 'progress'

export type LineRange = { start: number; end: number } // 1-based, inclusive

/** A file, optionally at a line range or, in a book, at a block by its id (`b7f3a2c`). */
export type Ref = { sourceId: string; path: string; range?: LineRange; block?: string }

export type Entry = { path: string; size: number } // path relative to root, '/' separators

export type SourceConfig = {
  include?: string[] // globs; default: everything
  ignore?: string[] // globs, applied after include
  maxFileBytes?: number // default 512 * 1024
  roles?: { glob: string; role: Role }[] // first match wins; default role 'work'
  /** Keeps the agent from editing a git or folder source (they're editable by default). */
  readOnly?: boolean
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
  /** Lines added to `path` by its latest change: uncommitted edits, else its last commit. */
  latestAdditions?(path: string): Promise<string[]>
  branch?(): Promise<string | null>
  /**
   * Present only on git sources. Runs an allowlisted git subcommand inside the repository.
   * Write subcommands require the source to be editable (`!config.readOnly`).
   */
  git?(command: string, args?: readonly string[]): Promise<GitCommandResult>
  /**
   * Present only on a git or folder source the agent may edit. Writes a text file (creating it
   * and its folders) or deletes one; the path must be one `list()` could return.
   */
  writeFile?(path: string, text: string): Promise<void>
  deleteFile?(path: string): Promise<void>
}
