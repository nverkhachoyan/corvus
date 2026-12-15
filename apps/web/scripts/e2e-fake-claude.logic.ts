export const SMOKE_QUERY = 'chlorophyll'
const SMOKE_MODEL = 'fake-claude-smoke'
export const SMOKE_OVERVIEW =
  'Notes on photosynthesis and a field book on herons. Start with how chlorophyll takes in light.'

type McpLaunch = { command: string; args: string[]; env: Record<string, string> }

export type FakeClaudeMode =
  | { kind: 'version' }
  | { kind: 'turn'; mcp: McpLaunch; sessionId: string }
  | { kind: 'complete' }
  | { kind: 'other' }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag)
  return at === -1 ? undefined : args[at + 1]
}

function readMcpLaunch(config: string): McpLaunch | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(config)
  } catch {
    return null
  }
  const servers = isRecord(parsed) ? parsed.mcpServers : undefined
  const corvus = isRecord(servers) ? servers.corvus : undefined
  if (!isRecord(corvus) || typeof corvus.command !== 'string') return null
  const args = Array.isArray(corvus.args)
    ? corvus.args.filter((a): a is string => typeof a === 'string')
    : []
  const env: Record<string, string> = {}
  if (isRecord(corvus.env)) {
    for (const [key, value] of Object.entries(corvus.env)) {
      if (typeof value === 'string') env[key] = value
    }
  }
  return { command: corvus.command, args, env }
}

export function fakeClaudeMode(args: readonly string[]): FakeClaudeMode {
  if (args.includes('--version')) return { kind: 'version' }
  const config = flagValue(args, '--mcp-config')
  const sessionId = flagValue(args, '--session-id') ?? flagValue(args, '--resume')
  const mcp = config === undefined ? null : readMcpLaunch(config)
  if (mcp && sessionId) return { kind: 'turn', mcp, sessionId }
  if (args.includes('--system-prompt')) return { kind: 'complete' }
  return { kind: 'other' }
}

export function firstRef(searchOutput: string): string | null {
  return searchOutput.match(/^\s*(\S+:\S+#L\d+(?:-\d+)?)/m)?.[1] ?? null
}

export function answerFor(ref: string): string {
  return `Chlorophyll absorbs mostly **blue and red** light (${ref}).`
}

export function answerChunks(answer: string, size = 12): string[] {
  const chunks: string[] = []
  for (let at = 0; at < answer.length; at += size) chunks.push(answer.slice(at, at + size))
  return chunks
}

export type ToolOutcome = { output: string; isError: boolean }

const TOOL_USE_ID = 'toolu_smoke_search'

export function toolLines(sessionId: string, outcome: ToolOutcome): unknown[] {
  return [
    {
      type: 'system',
      subtype: 'init',
      session_id: sessionId,
      model: SMOKE_MODEL,
      mcp_servers: [{ name: 'corvus', status: 'connected' }],
    },
    {
      type: 'assistant',
      session_id: sessionId,
      message: {
        model: SMOKE_MODEL,
        content: [
          {
            type: 'tool_use',
            id: TOOL_USE_ID,
            name: 'mcp__corvus__search',
            input: { query: SMOKE_QUERY },
          },
        ],
      },
    },
    {
      type: 'user',
      session_id: sessionId,
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: TOOL_USE_ID,
            content: [{ type: 'text', text: outcome.output }],
            is_error: outcome.isError,
          },
        ],
      },
    },
  ]
}

export function textDeltaLine(sessionId: string, text: string): unknown {
  return {
    type: 'stream_event',
    session_id: sessionId,
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  }
}

export function finishLines(sessionId: string, answer: string, durationMs: number): unknown[] {
  return [
    {
      type: 'assistant',
      session_id: sessionId,
      message: { model: SMOKE_MODEL, content: [{ type: 'text', text: answer }] },
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      duration_ms: durationMs,
      result: answer,
      session_id: sessionId,
    },
  ]
}

export function failureLine(sessionId: string, message: string): unknown {
  return {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: message,
    session_id: sessionId,
  }
}

export function searchFailure(outcome: ToolOutcome): string | null {
  if (outcome.isError) return `The fake Claude CLI's search call failed: ${outcome.output}`
  if (firstRef(outcome.output) === null) {
    return `The fake Claude CLI's search for "${SMOKE_QUERY}" returned no ref: ${outcome.output}`
  }
  return null
}

export function completeLines(text: string): unknown[] {
  return [
    { type: 'system', subtype: 'init', model: SMOKE_MODEL },
    { type: 'result', subtype: 'success', is_error: false, result: text },
  ]
}
