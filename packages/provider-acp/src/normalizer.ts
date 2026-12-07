import { extractTextOutput, isRecord, stripCorvusPrefix } from '@corvus/provider-core/process'
import type { ChatEvent } from '@corvus/shared/chat'

function extractToolNameAndInput(update: Record<string, unknown>): {
  name: string
  input: unknown
} {
  const meta = isRecord(update._meta) ? update._meta : undefined
  const rawInput = isRecord(update.rawInput) ? update.rawInput : undefined

  // Grok routes MCP tools through `use_tool` with rawInput.tool_name = 'corvus__<tool>'.
  if (
    meta &&
    isRecord(meta['x.ai/tool']) &&
    meta['x.ai/tool'].name === 'use_tool' &&
    rawInput &&
    typeof rawInput.tool_name === 'string'
  ) {
    const cleanName = stripCorvusPrefix(rawInput.tool_name)
    const innerInput =
      rawInput.arguments !== undefined
        ? rawInput.arguments
        : rawInput.input !== undefined
          ? rawInput.input
          : rawInput.tool_input !== undefined
            ? rawInput.tool_input
            : {}
    return { name: cleanName, input: innerInput }
  }

  for (const mcpMeta of [
    meta && isRecord(meta.antigravity) && isRecord(meta.antigravity.mcp)
      ? meta.antigravity.mcp
      : undefined,
    meta && isRecord(meta['gemini-cli']) && isRecord(meta['gemini-cli'].mcp)
      ? meta['gemini-cli'].mcp
      : undefined,
    meta && isRecord(meta.mcp) ? meta.mcp : undefined,
  ]) {
    if (!mcpMeta) continue
    const toolName =
      typeof mcpMeta.tool_name === 'string'
        ? mcpMeta.tool_name
        : typeof mcpMeta.toolName === 'string'
          ? mcpMeta.toolName
          : undefined
    if (toolName) {
      return {
        name: stripCorvusPrefix(toolName),
        input: update.rawInput ?? {},
      }
    }
  }

  const rawName =
    (typeof rawInput?.tool_name === 'string' && rawInput.tool_name) ||
    (typeof update.name === 'string' && update.name) ||
    (typeof update.title === 'string' && update.title) ||
    'tool'

  return {
    name: stripCorvusPrefix(rawName),
    input: update.rawInput ?? {},
  }
}

function extractAcpToolResult(update: Record<string, unknown>): {
  output: string
  isError: boolean
} {
  const status = typeof update.status === 'string' ? update.status : ''
  const rawOutput = update.rawOutput

  // Grok MCP result wrapper: { type: 'MCP', output: { OkayOutput } | { Error } }
  if (isRecord(rawOutput) && rawOutput.type === 'MCP' && isRecord(rawOutput.output)) {
    if (typeof rawOutput.output.Error === 'string') {
      return { output: rawOutput.output.Error, isError: true }
    }
    if (typeof rawOutput.output.OkayOutput === 'string') {
      return { output: rawOutput.output.OkayOutput, isError: status === 'failed' }
    }
  }

  const contentText = extractTextOutput(update.content)
  const output = contentText.length > 0 ? contentText : extractTextOutput(rawOutput)
  return {
    output,
    isError: status === 'failed' || status === 'error',
  }
}

export type AcpUpdateNormalizer = {
  handleNotification(method: string, params: unknown): ChatEvent[]
}

export function createAcpUpdateNormalizer(): AcpUpdateNormalizer {
  const emittedCalls = new Set<string>()
  const emittedResults = new Set<string>()

  return {
    handleNotification(method: string, params: unknown): ChatEvent[] {
      if (method !== 'session/update' || !isRecord(params)) return []
      const update = isRecord(params.update) ? params.update : params
      const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''

      if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
        const content = update.content
        if (isRecord(content) && content.type === 'text' && typeof content.text === 'string') {
          if (content.text.length > 0) {
            return [
              { type: kind === 'agent_message_chunk' ? 'text' : 'thinking', text: content.text },
            ]
          }
        }
        return []
      }

      if (kind === 'tool_call' || kind === 'tool_call_update') {
        const toolCallId =
          typeof update.toolCallId === 'string' && update.toolCallId.length > 0
            ? update.toolCallId
            : undefined
        if (!toolCallId) return []

        const events: ChatEvent[] = []
        if (!emittedCalls.has(toolCallId)) {
          emittedCalls.add(toolCallId)
          const { name, input } = extractToolNameAndInput(update)
          events.push({ type: 'tool_call', id: toolCallId, name, input })
        }

        const status = typeof update.status === 'string' ? update.status : ''
        if (
          (status === 'completed' || status === 'failed' || status === 'error') &&
          !emittedResults.has(toolCallId)
        ) {
          emittedResults.add(toolCallId)
          const { output, isError } = extractAcpToolResult(update)
          events.push({ type: 'tool_result', id: toolCallId, output, isError })
        }
        return events
      }

      return []
    },
  }
}
