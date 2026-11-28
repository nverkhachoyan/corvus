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
  signal?: AbortSignal
}

export type Detection = { available: boolean; detail: string }

/** A model choice; id `default` means the provider passes no model flag. */
export type ModelOption = { id: string; label: string; note?: string; resolved?: string }

export interface ChatProvider {
  readonly id: string
  readonly label: string
  /**
   * Choices for the model picker, starting with `default`. Providers may ask their CLI
   * (cached); they must fall back to a static list rather than fail.
   */
  listModels(): Promise<readonly ModelOption[]>
  detect(): Promise<Detection>
  /** Must always end with exactly one `done` event, including on failure or abort. */
  turn(input: TurnInput): AsyncIterable<ChatEvent>
}

/** How a harness CLI should start Corvus's MCP server. */
export type McpLaunch = { command: string; args: string[]; env: Record<string, string> }
