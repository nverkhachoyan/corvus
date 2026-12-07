import { JsonRpcError } from '@corvus/provider-core/jsonrpc'
import { extractTextOutput, isRecord } from '@corvus/provider-core/process'
import type { McpLaunch } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'

function formatTomlInlineTable(env: Record<string, string>): string {
  const entries = Object.entries(env).map(
    ([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`,
  )
  return `{ ${entries.join(', ')} }`
}

export function buildCodexSpawnArgs(mcp?: McpLaunch, mcpEnv?: Record<string, string>): string[] {
  const args: string[] = [
    'app-server',
    '--disable',
    'apps',
    '--disable',
    'connectors',
    '--disable',
    'plugins',
    '-c',
    'approval_policy="on-request"',
    '-c',
    'sandbox_mode="read-only"',
  ]
  if (mcp) {
    const mergedEnv = { ...mcp.env, ...mcpEnv }
    args.push(
      '-c',
      `mcp_servers.corvus.command=${JSON.stringify(mcp.command)}`,
      '-c',
      `mcp_servers.corvus.args=${JSON.stringify(mcp.args)}`,
      '-c',
      `mcp_servers.corvus.env=${formatTomlInlineTable(mergedEnv)}`,
    )
  }
  return args
}

export function handleCodexServerRequest(method: string, params: unknown): unknown {
  // Always decline shell and file modification approvals to enforce read-only sources.
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'item/fileChange/requestApproval' ||
    method === 'execCommandApproval' ||
    method === 'applyPatchApproval'
  ) {
    return { decision: 'decline' }
  }
  if (method.includes('mcp') && method.includes('Approval')) {
    const server =
      isRecord(params) && typeof params.server === 'string'
        ? params.server
        : isRecord(params) && typeof params.mcpServer === 'string'
          ? params.mcpServer
          : ''
    return { decision: server === 'corvus' ? 'accept' : 'decline' }
  }
  throw new JsonRpcError(-32601, `Unsupported server request: ${method}`)
}

export function extractCodexMcpResult(item: Record<string, unknown>): {
  output: string
  isError: boolean
} {
  if (item.error !== null && item.error !== undefined) {
    const errMsg =
      isRecord(item.error) && typeof item.error.message === 'string'
        ? item.error.message
        : extractTextOutput(item.error)
    return { output: errMsg, isError: true }
  }
  const result = item.result
  if (isRecord(result)) {
    const isError = result.isError === true
    const output =
      result.content !== undefined ? extractTextOutput(result.content) : extractTextOutput(result)
    return { output, isError }
  }
  return {
    output: extractTextOutput(result),
    isError: item.status === 'failed',
  }
}

type CodexReasoningState = {
  streamed: Map<string, number>
}

export function createCodexReasoningState(): CodexReasoningState {
  return { streamed: new Map() }
}

// Raw reasoning text (`item/reasoning/textDelta`) is intentionally ignored; only summaries emit.
export function codexReasoningEvents(
  method: string,
  params: Record<string, unknown>,
  state: CodexReasoningState,
): ChatEvent[] {
  if (method === 'item/reasoning/summaryTextDelta') {
    const delta = typeof params.delta === 'string' ? params.delta : ''
    const itemId = typeof params.itemId === 'string' ? params.itemId : ''
    const part = typeof params.summaryIndex === 'number' ? params.summaryIndex : 0
    const last = state.streamed.get(itemId)
    state.streamed.set(itemId, part)
    if (delta.length === 0) return []
    const text = last !== undefined && last !== part ? `\n\n${delta}` : delta
    return [{ type: 'thinking', text }]
  }
  if (method === 'item/completed' && isRecord(params.item) && params.item.type === 'reasoning') {
    const item = params.item
    if (typeof item.id === 'string' && state.streamed.has(item.id)) return []
    const parts = Array.isArray(item.summary)
      ? item.summary.flatMap((part) =>
          typeof part === 'string'
            ? [part]
            : isRecord(part) && typeof part.text === 'string'
              ? [part.text]
              : [],
        )
      : []
    const text = parts.filter((part) => part.length > 0).join('\n\n')
    return text.length > 0 ? [{ type: 'thinking', text }] : []
  }
  return []
}
