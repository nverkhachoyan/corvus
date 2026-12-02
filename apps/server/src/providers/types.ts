/**
 * The contract every chat provider implements (ADR-0003). Harness providers spawn an installed
 * agent CLI that reaches Corvus tools over MCP; API providers (later) run the tool loop in-process.
 */

import type { ChatEvent } from '@corvus/shared'

export type { ChatEvent }

export type ChatHistoryMessage = { role: 'user' | 'assistant'; content: string }

export type TurnInput = {
  /** The new user message. */
  prompt: string
  /** Corvus instructions plus the workspace digest. */
  system: string
  /** Earlier messages in this thread, oldest first, for providers that can't resume. */
  history: ChatHistoryMessage[]
  /** Session id from an earlier `session` event, if the provider supports resuming. */
  resume?: string
  model?: string
  /** An effort level from the model's `efforts`; omitted means the provider's default. */
  effort?: string
  fastMode?: boolean
  /** Extra environment for this turn's MCP server (e.g. the thread id for save tools). */
  mcpEnv?: Record<string, string>
  signal?: AbortSignal
}

export type Detection = { available: boolean; detail: string }

/** A model choice; id `default` means the provider passes no model flag. */
export type ModelOption = {
  id: string
  label: string
  note?: string
  resolved?: string
  /** Effort levels the model accepts; absent when it has no effort control. */
  efforts?: string[]
  fastMode?: boolean
}

export interface ChatProvider {
  readonly id: string
  readonly label: string
  /**
   * Choices for the model picker, starting with `default`. Providers may ask their CLI
   * (cached); they must fall back to a static list rather than fail.
   * When `opts.probe` is false, skip spawning the CLI and return the static fallback list.
   */
  listModels(opts?: { probe?: boolean }): Promise<readonly ModelOption[]>
  /** Why fast mode is unavailable for this provider overall, or null if it isn't blocked. */
  fastModeUnavailable?(): Promise<string | null>
  detect(): Promise<Detection>
  /** Must always end with exactly one `done` event, including on failure or abort. */
  turn(input: TurnInput): AsyncIterable<ChatEvent>
  /**
   * A one-shot request that may carry images (the PDF agent pass, ADR-0016). Providers that
   * can't send images leave it out.
   */
  complete?(input: CompleteInput): Promise<CompleteResult>
}

/** How a harness CLI should start Corvus's MCP server. */
export type McpLaunch = { command: string; args: string[]; env: Record<string, string> }

/** One request with no tools, no MCP and no session: a system prompt, text and images. */
export type CompleteInput = {
  system: string
  text: string
  /** PNG or JPEG bytes, sent before the text. */
  images?: { mediaType: 'image/png' | 'image/jpeg'; data: Uint8Array }[]
  model?: string
  signal?: AbortSignal
  timeoutMs?: number
}

export type CompleteResult = {
  text: string
  /** The model that answered, when the provider says. */
  model: string | null
  costUsd: number | null
}
