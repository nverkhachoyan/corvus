import { isRecord, stripCorvusPrefix } from '@corvus/provider-core/process'
import type { ChatEvent } from '@corvus/shared/chat'

const MAX_MALFORMED_LINES = 20
const TOOL_INPUT_STEP = 1024
const SESSION_NOT_FOUND_RE =
  /no conversation found|session[^.\n]*not found|could not find[^.\n]*session|unknown session|invalid session/i

type ResultInfo = {
  subtype: string | undefined
  isError: boolean
  durationMs: number | undefined
  resultText: string | undefined
  sessionId: string | undefined
  errors: string[] | undefined
}

type StreamState = {
  mcpCorvusIssue: string | undefined
  result: ResultInfo | undefined
  malformedLines: string[]
  reportedModel: string | undefined
  modelEmitted: boolean
  // Partial-message text/thinking already emitted and not yet matched by the repeating `assistant` block.
  streamedText: string
  streamedThinking: string
  toolInputs: Map<number, { id: string; name: string; chars: number; emitted: number }>
}

export function createStreamState(): StreamState {
  return {
    mcpCorvusIssue: undefined,
    result: undefined,
    malformedLines: [],
    reportedModel: undefined,
    modelEmitted: false,
    streamedText: '',
    streamedThinking: '',
    toolInputs: new Map(),
  }
}

function parseStreamEvent(event: Record<string, unknown>, state: StreamState): ChatEvent[] {
  const index = typeof event.index === 'number' ? event.index : -1
  if (event.type === 'message_start') {
    state.toolInputs.clear()
    return []
  }
  if (event.type === 'content_block_start') {
    const block = isRecord(event.content_block) ? event.content_block : undefined
    if (
      block?.type === 'tool_use' &&
      typeof block.id === 'string' &&
      typeof block.name === 'string'
    ) {
      const name = stripCorvusPrefix(block.name)
      state.toolInputs.set(index, { id: block.id, name, chars: 0, emitted: 0 })
      return [{ type: 'tool_input', id: block.id, name, chars: 0 }]
    }
    return []
  }
  if (event.type === 'content_block_delta') {
    const delta = isRecord(event.delta) ? event.delta : undefined
    if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
      state.streamedText += delta.text
      return [{ type: 'text', text: delta.text }]
    }
    if (
      delta?.type === 'thinking_delta' &&
      typeof delta.thinking === 'string' &&
      delta.thinking.length > 0
    ) {
      state.streamedThinking += delta.thinking
      return [{ type: 'thinking', text: delta.thinking }]
    }
    const tool = state.toolInputs.get(index)
    if (tool && delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
      tool.chars += delta.partial_json.length
      if (tool.chars - tool.emitted >= TOOL_INPUT_STEP) {
        tool.emitted = tool.chars
        return [{ type: 'tool_input', id: tool.id, name: tool.name, chars: tool.chars }]
      }
    }
    return []
  }
  if (event.type === 'content_block_stop') {
    state.toolInputs.delete(index)
  }
  return []
}

function unstreamed(
  text: string,
  state: StreamState,
  key: 'streamedText' | 'streamedThinking',
): string {
  const streamed = state[key]
  if (streamed.length === 0) return text
  if (text.startsWith(streamed)) {
    state[key] = ''
    return text.slice(streamed.length)
  }
  if (streamed.startsWith(text)) {
    state[key] = streamed.slice(text.length)
    return ''
  }
  state[key] = ''
  return text
}

// Kept local: differs from provider-core extractTextOutput on non-text items and objects.
function extractToolResultOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const item of content) {
      if (typeof item === 'string') {
        parts.push(item)
      } else if (isRecord(item) && item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text)
      }
    }
    return parts.join('\n')
  }
  if (content === null || content === undefined) return ''
  return JSON.stringify(content)
}

export function parseNdjsonLine(line: string, state: StreamState): ChatEvent[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    state.malformedLines.push(line)
    if (state.malformedLines.length > MAX_MALFORMED_LINES) {
      state.malformedLines.shift()
    }
    return []
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return []
  }

  if (parsed.type === 'system' && parsed.subtype === 'init') {
    if (Array.isArray(parsed.mcp_servers)) {
      for (const server of parsed.mcp_servers) {
        if (isRecord(server) && server.name === 'corvus' && typeof server.status === 'string') {
          if (server.status !== 'connected') {
            const extra =
              typeof server.error === 'string' && server.error.trim().length > 0
                ? ` (${server.error.trim()})`
                : ''
            state.mcpCorvusIssue = `MCP server "corvus" status: ${server.status}${extra}`
          }
        }
      }
    }
    const events: ChatEvent[] = []
    if (!state.modelEmitted && typeof parsed.model === 'string' && parsed.model.length > 0) {
      state.modelEmitted = true
      state.reportedModel = parsed.model
      events.push({ type: 'model', model: parsed.model })
    }
    return events
  }

  if (parsed.type === 'stream_event') {
    return isRecord(parsed.event) ? parseStreamEvent(parsed.event, state) : []
  }

  if (parsed.type === 'assistant') {
    const message = isRecord(parsed.message) ? parsed.message : undefined
    const content = Array.isArray(message?.content) ? message.content : []
    const events: ChatEvent[] = []
    const reportedModel =
      (message && typeof message.model === 'string' && message.model.length > 0
        ? message.model
        : undefined) ??
      (typeof parsed.model === 'string' && parsed.model.length > 0 ? parsed.model : undefined)
    if (!state.modelEmitted && reportedModel) {
      state.modelEmitted = true
      state.reportedModel = reportedModel
      events.push({ type: 'model', model: reportedModel })
    }
    for (const block of content) {
      if (!isRecord(block) || typeof block.type !== 'string') continue
      if (block.type === 'text' && typeof block.text === 'string') {
        const text = unstreamed(block.text, state, 'streamedText')
        if (text.length > 0) {
          events.push({ type: 'text', text })
        }
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        // `redacted_thinking` blocks carry no readable text and emit nothing.
        const text = unstreamed(block.thinking, state, 'streamedThinking')
        if (text.length > 0) {
          events.push({ type: 'thinking', text })
        }
      } else if (
        block.type === 'tool_use' &&
        typeof block.id === 'string' &&
        typeof block.name === 'string'
      ) {
        events.push({
          type: 'tool_call',
          id: block.id,
          name: stripCorvusPrefix(block.name),
          input: block.input,
        })
      }
    }
    return events
  }

  if (parsed.type === 'user') {
    const message = isRecord(parsed.message) ? parsed.message : undefined
    const content = Array.isArray(message?.content) ? message.content : []
    const events: ChatEvent[] = []
    for (const block of content) {
      if (!isRecord(block) || block.type !== 'tool_result') continue
      if (typeof block.tool_use_id !== 'string') continue
      events.push({
        type: 'tool_result',
        id: block.tool_use_id,
        output: extractToolResultOutput(block.content),
        isError: block.is_error === true,
      })
    }
    return events
  }

  if (parsed.type === 'result') {
    const errors = Array.isArray(parsed.errors)
      ? parsed.errors.filter((item): item is string => typeof item === 'string')
      : undefined
    state.result = {
      subtype: typeof parsed.subtype === 'string' ? parsed.subtype : undefined,
      isError: parsed.is_error === true,
      durationMs: typeof parsed.duration_ms === 'number' ? parsed.duration_ms : undefined,
      resultText: typeof parsed.result === 'string' ? parsed.result : undefined,
      sessionId: typeof parsed.session_id === 'string' ? parsed.session_id : undefined,
      errors: errors && errors.length > 0 ? errors : undefined,
    }
    return []
  }

  return []
}

export function buildFailureError(params: {
  bin: string
  spawnError: Error | null
  exitCode: number | null
  exitSignal: NodeJS.Signals | null
  state: StreamState
  stderrTail: string
  resumedSessionId: string | undefined
  expectedSessionId: string
}): string {
  const {
    bin,
    spawnError,
    exitCode,
    exitSignal,
    state,
    stderrTail,
    resumedSessionId,
    expectedSessionId,
  } = params
  const parts: string[] = []

  const resultText = state.result?.resultText?.trim()
  const resultErrors = state.result?.errors?.map((e) => e.trim()).filter((e) => e.length > 0)

  const combinedText = [resultText ?? '', ...(resultErrors ?? []), stderrTail].join('\n')
  if (resumedSessionId !== undefined && SESSION_NOT_FOUND_RE.test(combinedText)) {
    parts.push(`Session '${resumedSessionId}' not found`)
  }

  if (spawnError) {
    parts.push(`Failed to start '${bin}': ${spawnError.message}`)
  }

  if (resultText && resultText.length > 0) {
    parts.push(resultText)
  }

  if (resultErrors && resultErrors.length > 0) {
    const joined = resultErrors.join('; ')
    if (!resultText?.includes(joined)) {
      parts.push(joined)
    }
  }

  if (state.result?.subtype && state.result.subtype !== 'success') {
    parts.push(`result subtype: ${state.result.subtype}`)
  } else if (!state.result && !spawnError) {
    parts.push('Claude Code exited without a result event')
  }

  if (state.mcpCorvusIssue) {
    parts.push(state.mcpCorvusIssue)
  }

  if (state.result?.sessionId && state.result.sessionId !== expectedSessionId) {
    parts.push(`session_id mismatch (expected ${expectedSessionId}, got ${state.result.sessionId})`)
  }

  if (exitCode !== null && exitCode !== 0) {
    parts.push(`exit code ${exitCode}`)
  } else if (exitSignal !== null) {
    parts.push(`terminated by signal ${exitSignal}`)
  }

  if (state.malformedLines.length > 0) {
    parts.push(
      `malformed stdout (${state.malformedLines.length} line${state.malformedLines.length === 1 ? '' : 's'}): ${state.malformedLines.slice(-3).join(' | ')}`,
    )
  }

  const summary = parts.length > 0 ? parts.join('; ') : 'Claude Code turn failed'
  if (stderrTail.length > 0) {
    return `${summary}\nstderr:\n${stderrTail}`
  }
  return summary
}
