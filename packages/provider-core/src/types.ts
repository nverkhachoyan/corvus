import type { ChatEvent } from '@corvus/shared/chat'

export type ChatHistoryMessage = { role: 'user' | 'assistant'; content: string }

export type TurnInput = {
  prompt: string
  system: string
  history: ChatHistoryMessage[]
  resume?: string
  model?: string
  effort?: string
  fastMode?: boolean
  mcpEnv?: Record<string, string>
  signal?: AbortSignal
}

export type Detection = { available: boolean; detail: string }

export type ModelOption = {
  id: string
  label: string
  note?: string
  resolved?: string
  efforts?: string[]
  fastMode?: boolean
}

export interface ChatProvider {
  readonly id: string
  readonly label: string
  /** Starts with `default` and falls back to a static list on error; `probe: false` skips CLI spawn. */
  listModels(opts?: { probe?: boolean }): Promise<readonly ModelOption[]>
  fastModeUnavailable?(): Promise<string | null>
  detect(): Promise<Detection>
  /** Must always end with exactly one `done` event, including on failure or abort. */
  turn(input: TurnInput): AsyncIterable<ChatEvent>
  complete?(input: CompleteInput): Promise<CompleteResult>
}

export type McpLaunch = { command: string; args: string[]; env: Record<string, string> }

export type CompleteInput = {
  system: string
  text: string
  images?: { mediaType: 'image/png' | 'image/jpeg'; data: Uint8Array }[]
  model?: string
  signal?: AbortSignal
  timeoutMs?: number
}

export type CompleteResult = {
  text: string
  model: string | null
  costUsd: number | null
}
