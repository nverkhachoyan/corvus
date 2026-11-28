/**
 * The contract every chat provider implements (ADR-0003). Harness providers spawn an installed
 * agent CLI that reaches Corvus tools over MCP; API providers (later) run the tool loop in-process.
 */

export type ChatEvent =
  /** The provider's own session id, stored on the thread as a resume hint. */
  | { type: 'session'; sessionId: string }
  /** Assistant text. Providers may emit whole blocks or deltas; consumers concatenate. */
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | {
      type: 'done'
      status: 'completed' | 'interrupted' | 'failed'
      error?: string
      durationMs?: number
    }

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

export interface ChatProvider {
  readonly id: string
  readonly label: string
  detect(): Promise<Detection>
  /** Must always end with exactly one `done` event, including on failure or abort. */
  turn(input: TurnInput): AsyncIterable<ChatEvent>
}

/** How a harness CLI should start Corvus's MCP server. */
export type McpLaunch = { command: string; args: string[]; env: Record<string, string> }
