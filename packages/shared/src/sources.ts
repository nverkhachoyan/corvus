import type { Role } from './common.ts'

export type SourceDto = {
  id: string
  kind: 'git' | 'folder' | 'file' | 'book'
  rootPath: string
  roles: { glob: string; role: Role }[]
  ignore: string[]
  lastIndexedAt: string | null
  files: number
  chunks: number
  git: {
    branch: string | null
    head: string | null
    uncommitted: number
    /** Two-letter porcelain status per path (capped at 500; untracked folders end in `/`). */
    changes: { path: string; status: string }[]
  } | null
  file: { path: string; bytes: number } | null
  book: { title: string; chapters: { id: string; title: string }[] } | null
  /** A folder or git source's own `.corvus.yml`: its extra ignore and role rules, or why it was ignored. */
  manifest: {
    path: string
    ignore: string[]
    roles: { glob: string; role: Role }[]
    error: string | null
  } | null
  watching: boolean
  editable: boolean
  /** A repository Corvus cloned from a public https address and pulls every hour. */
  remote: { url: string; pulledAt: string | null; error: string | null } | null
}

export type UpdateSourceRequest = { editable: boolean }

export type SourceEditDto = {
  id: string
  sourceId: string
  path: string
  created: boolean
  added: number
  removed: number
  createdAt: string
  undoneAt: string | null
}

export type SourceEditDetailDto = SourceEditDto & { before: string | null; after: string }

export type AddSourceRequest = {
  id: string
  path: string
  kind?: 'git' | 'folder'
  ignore?: string[]
  roles?: { glob: string; role: Role }[]
}

export type CloneSourceRequest = {
  id: string
  url: string
  ignore?: string[]
  roles?: { glob: string; role: Role }[]
}

export type PullResultDto = {
  changed: boolean
  head: string | null
  pulledAt: string
  index: Omit<IndexResultDto, 'durationMs'> | null
}

export type UploadSourceRequest = {
  id: string
  name: string
  text: string
}

export type WebsiteSourceRequest = {
  id: string
  url: string
  title?: string
}

export type WebsiteSourceResult = {
  source: SourceDto
  chapters: number
  warnings: string[]
}

export type IndexResultDto = {
  added: number
  updated: number
  removed: number
  unchanged: number
  chunks: number
  durationMs: number
}

export type FileDto = {
  ref: string
  sourceId: string
  path: string
  text: string
  totalLines: number
  range: { start: number; end: number } | null
}

export type ListEntryDto = { name: string; path: string; kind: 'dir' | 'file'; size?: number }

export type ListDto = { ref: string; entries: ListEntryDto[] }

export type SearchHitDto = {
  ref: string
  sourceId: string
  path: string
  startLine: number
  endLine: number
  heading: string | null
  role: Role
  snippet: string
  score: number
}
