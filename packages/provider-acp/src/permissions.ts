import { JsonRpcError, type JsonRpcServerRequestHandler } from '@corvus/provider-core/jsonrpc'
import { isRecord } from '@corvus/provider-core/process'
import type { McpLaunch } from '@corvus/provider-core/types'

export type AcpMcpServerStdio = {
  name: string
  command: string
  args: string[]
  env: { name: string; value: string }[]
}

export function buildAcpMcpServers(
  mcp: McpLaunch,
  mcpEnv?: Record<string, string>,
): AcpMcpServerStdio[] {
  const mergedEnv = { ...mcp.env, ...mcpEnv }
  return [
    {
      name: 'corvus',
      command: mcp.command,
      args: [...mcp.args],
      env: Object.entries(mergedEnv).map(([name, value]) => ({ name, value })),
    },
  ]
}

function hasServerPrefix(name: string, server: string): boolean {
  return (
    name.startsWith(`mcp__${server}__`) ||
    name.startsWith(`mcp_${server}_`) ||
    name.startsWith(`${server}__`) ||
    name.startsWith(`${server}.`) ||
    name.startsWith(`${server}:`)
  )
}

/** Sandbox invariant: only allow Corvus MCP tools; reject all built-in shell/edit/fs/web tools. */
export function isCorvusAcpToolCall(toolCall: unknown, allowedServer = 'corvus'): boolean {
  if (!isRecord(toolCall)) return false

  const meta = isRecord(toolCall._meta) ? toolCall._meta : undefined
  const rawInput = isRecord(toolCall.rawInput) ? toolCall.rawInput : undefined

  for (const ns of ['antigravity', 'gemini-cli'] as const) {
    if (meta && isRecord(meta[ns]) && isRecord(meta[ns].mcp)) {
      const mcpMeta = meta[ns].mcp
      const serverName =
        typeof mcpMeta.server_name === 'string'
          ? mcpMeta.server_name
          : typeof mcpMeta.serverName === 'string'
            ? mcpMeta.serverName
            : undefined
      if (serverName !== undefined) {
        return serverName === allowedServer
      }
    }
  }

  // Grok routes MCP calls via `use_tool` with `rawInput.tool_name = '<server>__*'`.
  if (meta && isRecord(meta['x.ai/tool'])) {
    const xaiToolName = meta['x.ai/tool'].name
    if (xaiToolName === 'use_tool') {
      const target = typeof rawInput?.tool_name === 'string' ? rawInput.tool_name : ''
      return target.startsWith(`${allowedServer}__`)
    }
    if (typeof xaiToolName === 'string' && xaiToolName.length > 0) {
      return hasServerPrefix(xaiToolName, allowedServer)
    }
  }

  if (meta && typeof meta.mcpServer === 'string') {
    return meta.mcpServer === allowedServer
  }
  if (meta && isRecord(meta.mcp)) {
    const serverName =
      typeof meta.mcp.serverName === 'string'
        ? meta.mcp.serverName
        : typeof meta.mcp.server_name === 'string'
          ? meta.mcp.server_name
          : undefined
    if (serverName !== undefined) {
      return serverName === allowedServer
    }
  }
  if (rawInput && typeof rawInput.server === 'string') {
    return rawInput.server === allowedServer
  }
  if (
    rawInput &&
    typeof rawInput.tool_name === 'string' &&
    hasServerPrefix(rawInput.tool_name, allowedServer)
  ) {
    return true
  }

  if (typeof toolCall.name === 'string' && toolCall.name.length > 0) {
    return hasServerPrefix(toolCall.name, allowedServer)
  }

  const title = typeof toolCall.title === 'string' ? toolCall.title : ''
  if (hasServerPrefix(title, allowedServer)) return true

  return false
}

function pickPermissionOptionId(
  options: unknown,
  preferredKinds: readonly string[],
): string | null {
  if (!Array.isArray(options)) return null
  for (const kind of preferredKinds) {
    for (const option of options) {
      if (
        isRecord(option) &&
        option.kind === kind &&
        typeof option.optionId === 'string' &&
        option.optionId.length > 0
      ) {
        return option.optionId
      }
    }
  }
  return null
}

/** Sandbox handler: approves only `allowedServer` MCP permissions and rejects all `fs/*`/`terminal/*` callbacks. */
export function createCorvusAcpServerRequestHandler(
  allowedServer: string | null = 'corvus',
): JsonRpcServerRequestHandler {
  return (method: string, params: unknown) => {
    if (method === 'session/request_permission' || method === 'session/requestPermission') {
      const req = isRecord(params) ? params : {}
      const allowed =
        allowedServer !== null &&
        allowedServer.length > 0 &&
        isCorvusAcpToolCall(req.toolCall, allowedServer)
      if (allowed) {
        const optionId = pickPermissionOptionId(req.options, ['allow_once', 'allow_always'])
        if (optionId) {
          return { outcome: { outcome: 'selected', optionId } }
        }
        return { outcome: { outcome: 'selected', optionId: 'proceed_once' } }
      }
      const rejectId = pickPermissionOptionId(req.options, ['reject_once', 'reject_always'])
      if (rejectId) {
        return { outcome: { outcome: 'selected', optionId: rejectId } }
      }
      return { outcome: { outcome: 'cancelled' } }
    }

    if (method.startsWith('fs/') || method.startsWith('terminal/')) {
      throw new JsonRpcError(-32601, `Method '${method}' is disabled by Corvus read-only sandbox`)
    }

    throw new JsonRpcError(-32601, `Unsupported client method: ${method}`)
  }
}
