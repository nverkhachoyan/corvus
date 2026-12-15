const SMOKE_QUERY = 'chlorophyll'
const SMOKE_MODEL = 'fake-claude-smoke'
export const SMOKE_OVERVIEW =
  'Notes on photosynthesis and a field book on herons. Start with how chlorophyll takes in light.'
export const SMOKE_EDIT_REQUEST = 'Add to my photosynthesis note that leaves reflect green light.'
export const SMOKE_EDIT = {
  ref: 'notes:notes/photosynthesis.md',
  old: 'Chlorophyll absorbs mostly blue and red light.',
  new: 'Chlorophyll absorbs mostly blue and red light.\nLeaves look green because they reflect green light.',
}
export const SMOKE_EDIT_ANSWER =
  'I added a line on why leaves look green to your photosynthesis note.'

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

export type ToolCall = { name: string; input: Record<string, unknown> }

export const SEARCH_CALL: ToolCall = { name: 'search', input: { query: SMOKE_QUERY } }
export const EDIT_CALL: ToolCall = { name: 'edit_file', input: SMOKE_EDIT }

export function callFor(prompt: string): ToolCall {
  return prompt.includes(SMOKE_EDIT_REQUEST) ? EDIT_CALL : SEARCH_CALL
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

export function toolLines(sessionId: string, call: ToolCall, outcome: ToolOutcome): unknown[] {
  const toolUseId = `toolu_smoke_${call.name}`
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
            id: toolUseId,
            name: `mcp__corvus__${call.name}`,
            input: call.input,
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
            tool_use_id: toolUseId,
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

export function editFailure(outcome: ToolOutcome): string | null {
  if (outcome.isError) return `The fake Claude CLI's edit_file call failed: ${outcome.output}`
  if (!/^edit e[0-9a-f]+: edited /m.test(outcome.output)) {
    return `The fake Claude CLI's edit_file call reported no edit: ${outcome.output}`
  }
  return null
}

export function turnAnswer(
  call: ToolCall,
  outcome: ToolOutcome,
): { answer: string } | { failure: string } {
  if (call.name === EDIT_CALL.name) {
    const failure = editFailure(outcome)
    return failure === null ? { answer: SMOKE_EDIT_ANSWER } : { failure }
  }
  const failure = searchFailure(outcome)
  const ref = firstRef(outcome.output)
  if (failure !== null || ref === null) return { failure: failure ?? 'no ref' }
  return { answer: answerFor(ref) }
}

export function completeLines(text: string): unknown[] {
  return [
    { type: 'system', subtype: 'init', model: SMOKE_MODEL },
    { type: 'result', subtype: 'success', is_error: false, result: text },
  ]
}
