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
export const SMOKE_CREATE_REQUEST = 'Start a new note on herons for me.'
export const SMOKE_CREATE = {
  ref: 'notes:notes/herons.md',
  content: '# Herons\n\nA heron waits in the shallows until the fish forgets it is there.\n',
}
export const SMOKE_CREATE_ANSWER = 'I started a note on herons for you.'
export const SMOKE_STOP_REQUEST = 'Walk me through how a heron hunts, step by step.'
export const SMOKE_STOP_PARTIAL = 'First the heron wades out and stands very still'
export const HANG_PID_FILE = 'hanging-turn.pid'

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
export const CREATE_CALL: ToolCall = { name: 'write_file', input: SMOKE_CREATE }

// A hanging turn streams the start of its answer and then waits to be stopped.
export type TurnPlan = { call: ToolCall; hang: boolean }

export function planFor(prompt: string): TurnPlan {
  if (prompt.includes(SMOKE_EDIT_REQUEST)) return { call: EDIT_CALL, hang: false }
  if (prompt.includes(SMOKE_CREATE_REQUEST)) return { call: CREATE_CALL, hang: false }
  return { call: SEARCH_CALL, hang: prompt.includes(SMOKE_STOP_REQUEST) }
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

const EDIT_ACTIONS: Record<string, string> = { edit_file: 'edited', write_file: 'created' }

export function editFailure(call: ToolCall, outcome: ToolOutcome): string | null {
  if (outcome.isError) return `The fake Claude CLI's ${call.name} call failed: ${outcome.output}`
  const action = EDIT_ACTIONS[call.name] ?? 'edited'
  if (!new RegExp(`^edit e[0-9a-f]+: ${action} `, 'm').test(outcome.output)) {
    return `The fake Claude CLI's ${call.name} call reported nothing ${action}: ${outcome.output}`
  }
  return null
}

export function turnAnswer(
  plan: TurnPlan,
  outcome: ToolOutcome,
): { answer: string } | { failure: string } {
  const { call } = plan
  if (call.name === EDIT_CALL.name || call.name === CREATE_CALL.name) {
    const failure = editFailure(call, outcome)
    if (failure !== null) return { failure }
    return { answer: call.name === EDIT_CALL.name ? SMOKE_EDIT_ANSWER : SMOKE_CREATE_ANSWER }
  }
  const failure = searchFailure(outcome)
  const ref = firstRef(outcome.output)
  if (failure !== null || ref === null) return { failure: failure ?? 'no ref' }
  return { answer: plan.hang ? SMOKE_STOP_PARTIAL : answerFor(ref) }
}

export function completeLines(text: string): unknown[] {
  return [
    { type: 'system', subtype: 'init', model: SMOKE_MODEL },
    { type: 'result', subtype: 'success', is_error: false, result: text },
  ]
}
