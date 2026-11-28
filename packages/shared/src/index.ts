/**
 * The HTTP API contract between apps/server and apps/web. Types only: both sides use
 * `import type`, so nothing here exists at runtime.
 */

export type Role = 'reference' | 'work' | 'progress'

/** Streamed chat events (same shape the providers emit). */
export type ChatEvent =
  | { type: 'session'; sessionId: string }
  /** The model the provider actually runs, as it reports it (e.g. `claude-opus-5-5`). */
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | {
      type: 'done'
      status: 'completed' | 'interrupted' | 'failed'
      error?: string
      durationMs?: number
    }

/** Server-sent events on POST /api/threads/:id/turn. Each SSE `data:` line is one of these. */
export type TurnStreamEvent =
  | { type: 'user_message'; message: MessageDto }
  | { type: 'event'; event: ChatEvent }
  | { type: 'assistant_message'; message: MessageDto }
  | { type: 'error'; error: string }

export type SourceDto = {
  id: string
  kind: 'git' | 'folder'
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
  } | null
  watching: boolean
}

export type StatusDto = {
  sources: SourceDto[]
  providers: ProviderDto[]
}

export type ProviderDto = {
  id: string
  label: string
  available: boolean
  detail: string
  models: ModelOptionDto[]
  /** Why fast mode can't be used with this provider at all, when the provider knows. */
  fastModeUnavailable?: string
}

/**
 * A model choice a provider accepts. `default` means "don't pass a model": the provider's
 * own configuration decides (for Claude Code, the user's CLI setting).
 */
export type ModelOptionDto = {
  id: string
  label: string
  note?: string
  /** The concrete model this choice runs, when the provider can tell (e.g. `claude-opus-5-5`). */
  resolved?: string
  /** Effort levels the model accepts (e.g. low…max); absent when it has no effort control. */
  efforts?: string[]
  /** Whether the model supports fast mode (faster output at a higher cost). */
  fastMode?: boolean
}

export type AddSourceRequest = {
  id: string
  path: string
  kind?: 'git' | 'folder'
  ignore?: string[]
  roles?: { glob: string; role: Role }[]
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
  /** Whole file text (subject to the source's size limit). The client highlights `range`. */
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

export type ThreadDto = {
  id: string
  title: string | null
  provider: string | null
  /** The model option chosen for this thread; null means `default`. */
  model: string | null
  /** The effort level chosen for this thread; null means the provider's default. */
  effort: string | null
  fastMode: boolean
  createdAt: string
  /** Time of the newest message, or createdAt. */
  updatedAt: string
}

export type MessageDto = {
  id: number
  threadId: string
  role: 'user' | 'assistant'
  content: string
  /** tool_call / tool_result events of an assistant turn. */
  events: ChatEvent[]
  /** For assistant messages, the model that produced it as the provider reported it. */
  model: string | null
  /** For assistant messages, the effort and fast-mode settings the turn was run with. */
  effort: string | null
  fastMode: boolean
  createdAt: string
}

export type ThreadDetailDto = { thread: ThreadDto; messages: MessageDto[] }

export type CreateThreadRequest = {
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
}
/**
 * `model` is a ModelOptionDto id and `effort` one of its `efforts`; both are saved on the
 * thread (`default` clears either). `fastMode` is saved too.
 */
export type TurnRequest = {
  text: string
  provider?: string
  model?: string
  effort?: string
  fastMode?: boolean
}

/** Every non-2xx response has this body. */
export type ApiError = { error: string }
