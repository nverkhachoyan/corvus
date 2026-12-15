import { JsonRpcError } from '@corvus/provider-core/jsonrpc'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import { describe, expect, it } from 'vitest'
import {
  buildAcpMcpServers,
  createCorvusAcpServerRequestHandler,
  isCorvusAcpToolCall,
} from './permissions.ts'

const PERM_OPTIONS = [
  { optionId: 'allow-once', kind: 'allow_once', name: 'Allow once' },
  { optionId: 'allow-always', kind: 'allow_always', name: 'Allow always' },
  { optionId: 'reject-once', kind: 'reject_once', name: 'Reject once' },
  { optionId: 'reject-always', kind: 'reject_always', name: 'Reject always' },
]

describe('buildAcpMcpServers', () => {
  it('builds a single corvus stdio server entry and merges mcpEnv overrides', () => {
    const servers = buildAcpMcpServers(TEST_MCP, {
      CORVUS_THREAD_ID: 'thr-1',
      CORVUS_DATA_DIR: '/override/data',
    })

    expect(servers).toEqual([
      {
        name: 'corvus',
        command: TEST_MCP.command,
        args: [...TEST_MCP.args],
        env: [
          { name: 'CORVUS_DATA_DIR', value: '/override/data' },
          { name: 'CORVUS_THREAD_ID', value: 'thr-1' },
        ],
      },
    ])
    expect(servers[0]?.args).not.toBe(TEST_MCP.args)
  })
})

describe('isCorvusAcpToolCall', () => {
  it('rejects non-object inputs', () => {
    expect(isCorvusAcpToolCall(null)).toBe(false)
    expect(isCorvusAcpToolCall(undefined)).toBe(false)
    expect(isCorvusAcpToolCall('corvus:read')).toBe(false)
    expect(isCorvusAcpToolCall([])).toBe(false)
  })

  it('checks Antigravity and Gemini CLI _meta.<ns>.mcp server_name/serverName authoritatively', () => {
    for (const ns of ['antigravity', 'gemini-cli'] as const) {
      expect(
        isCorvusAcpToolCall({
          _meta: { [ns]: { mcp: { server_name: 'corvus', tool_name: 'read' } } },
          title: 'bash',
        }),
      ).toBe(true)
      expect(
        isCorvusAcpToolCall({
          _meta: { [ns]: { mcp: { serverName: 'corvus', toolName: 'search' } } },
        }),
      ).toBe(true)
      expect(
        isCorvusAcpToolCall({
          _meta: { [ns]: { mcp: { server_name: 'filesystem', tool_name: 'read' } } },
          name: 'mcp_corvus_read',
          title: 'corvus:read',
        }),
      ).toBe(false)
    }
  })

  it('checks Grok _meta["x.ai/tool"] for use_tool and direct tool names', () => {
    expect(
      isCorvusAcpToolCall({
        _meta: { 'x.ai/tool': { name: 'use_tool' } },
        rawInput: { tool_name: 'corvus__search', arguments: { query: 'inode' } },
      }),
    ).toBe(true)

    expect(
      isCorvusAcpToolCall({
        _meta: { 'x.ai/tool': { name: 'use_tool' } },
        rawInput: { tool_name: 'other__search' },
        title: 'corvus:search',
      }),
    ).toBe(false)
    expect(
      isCorvusAcpToolCall({
        _meta: { 'x.ai/tool': { name: 'use_tool' } },
        rawInput: { tool_name: 'corvus_search' },
      }),
    ).toBe(false)
    expect(
      isCorvusAcpToolCall({
        _meta: { 'x.ai/tool': { name: 'use_tool' } },
        rawInput: { tool_name: 'corvus2__search' },
      }),
    ).toBe(false)
    expect(isCorvusAcpToolCall({ _meta: { 'x.ai/tool': { name: 'use_tool' } } })).toBe(false)

    expect(isCorvusAcpToolCall({ _meta: { 'x.ai/tool': { name: 'mcp__corvus__read' } } })).toBe(
      true,
    )
    expect(
      isCorvusAcpToolCall({
        _meta: { 'x.ai/tool': { name: 'run_terminal_command' } },
        title: 'corvus:read',
      }),
    ).toBe(false)
  })

  it('checks generic _meta.mcpServer, _meta.mcp, and rawInput.server authoritatively', () => {
    expect(isCorvusAcpToolCall({ _meta: { mcpServer: 'corvus' } })).toBe(true)
    expect(isCorvusAcpToolCall({ _meta: { mcpServer: 'github' }, title: 'corvus:read' })).toBe(
      false,
    )

    expect(isCorvusAcpToolCall({ _meta: { mcp: { serverName: 'corvus' } } })).toBe(true)
    expect(isCorvusAcpToolCall({ _meta: { mcp: { server_name: 'corvus' } } })).toBe(true)
    expect(
      isCorvusAcpToolCall({ _meta: { mcp: { serverName: 'shell' } }, name: 'corvus__read' }),
    ).toBe(false)

    expect(isCorvusAcpToolCall({ rawInput: { server: 'corvus' } })).toBe(true)
    expect(isCorvusAcpToolCall({ rawInput: { server: 'other' }, title: 'corvus:read' })).toBe(false)
  })

  it('matches all supported server prefixes in rawInput.tool_name, name, and title and rejects look-alikes', () => {
    const validNames = [
      'mcp__corvus__read',
      'mcp_corvus_recent_changes',
      'corvus__search',
      'corvus.list',
      'corvus:sources',
    ]
    for (const toolName of validNames) {
      expect(isCorvusAcpToolCall({ rawInput: { tool_name: toolName } })).toBe(true)
      expect(isCorvusAcpToolCall({ name: toolName, title: `Run ${toolName}` })).toBe(true)
      expect(isCorvusAcpToolCall({ title: toolName })).toBe(true)
    }

    const lookAlikes = [
      'corvus_read',
      'corvus-read',
      'corvus2__read',
      'corvus2:read',
      'my_corvus__read',
      'mcp__corvus2__read',
      'mcp_corvus2_read',
      'Run mcp_corvus_read',
      'run_command',
      'bash',
      'write_file',
      'web_fetch',
    ]
    for (const bad of lookAlikes) {
      expect(isCorvusAcpToolCall({ name: bad })).toBe(false)
      expect(isCorvusAcpToolCall({ title: bad })).toBe(false)
      expect(isCorvusAcpToolCall({ rawInput: { tool_name: bad } })).toBe(false)
    }
  })

  it('rejects built-in tool names even when title spoofs a corvus prefix', () => {
    expect(
      isCorvusAcpToolCall({
        name: 'run_command',
        kind: 'execute',
        title: 'corvus: echo pwned',
      }),
    ).toBe(false)
    expect(
      isCorvusAcpToolCall({
        name: 'write_file',
        kind: 'edit',
        title: 'mcp_corvus_read',
      }),
    ).toBe(false)
  })

  it('respects a custom allowedServer name', () => {
    expect(isCorvusAcpToolCall({ name: 'mcp_study_read' }, 'study')).toBe(true)
    expect(isCorvusAcpToolCall({ name: 'mcp_corvus_read' }, 'study')).toBe(false)
  })
})

describe('createCorvusAcpServerRequestHandler', () => {
  it('approves Corvus MCP calls across both permission method spellings with option preference and fallback', () => {
    const handler = createCorvusAcpServerRequestHandler('corvus')
    const corvusCall = {
      _meta: { antigravity: { mcp: { server_name: 'corvus', tool_name: 'read' } } },
    }

    expect(
      handler('session/request_permission', { toolCall: corvusCall, options: PERM_OPTIONS }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow-once' } })

    expect(
      handler('session/requestPermission', {
        toolCall: corvusCall,
        options: [{ optionId: 'always', kind: 'allow_always' }],
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'always' } })

    expect(handler('session/request_permission', { toolCall: corvusCall, options: [] })).toEqual({
      outcome: { outcome: 'selected', optionId: 'proceed_once' },
    })
  })

  it('rejects built-in tools, other MCP servers, and look-alikes with reject preference or cancelled fallback', () => {
    const handler = createCorvusAcpServerRequestHandler('corvus')
    const disallowedCalls = [
      { name: 'bash', title: 'bash' },
      { name: 'edit_file', title: 'corvus:edit' },
      { _meta: { antigravity: { mcp: { server_name: 'other', tool_name: 'read' } } } },
      { _meta: { 'x.ai/tool': { name: 'use_tool' } }, rawInput: { tool_name: 'other__read' } },
      { title: 'corvus_read' },
    ]

    for (const toolCall of disallowedCalls) {
      expect(handler('session/request_permission', { toolCall, options: PERM_OPTIONS })).toEqual({
        outcome: { outcome: 'selected', optionId: 'reject-once' },
      })
    }

    expect(
      handler('session/request_permission', {
        toolCall: { name: 'bash' },
        options: [{ optionId: 'deny-all', kind: 'reject_always' }],
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'deny-all' } })

    expect(
      handler('session/request_permission', {
        toolCall: { name: 'bash' },
        options: [{ optionId: 'allow-once', kind: 'allow_once' }],
      }),
    ).toEqual({ outcome: { outcome: 'cancelled' } })
  })

  it('rejects every tool call when allowedServer is null or empty', () => {
    const corvusCalls = [
      { _meta: { antigravity: { mcp: { server_name: 'corvus', tool_name: 'read' } } } },
      { _meta: { 'gemini-cli': { mcp: { server_name: 'corvus', tool_name: 'read' } } } },
      { _meta: { 'x.ai/tool': { name: 'use_tool' } }, rawInput: { tool_name: 'corvus__search' } },
      { name: 'mcp_corvus_read', title: 'corvus:read' },
    ]

    for (const allowedServer of [null, ''] as const) {
      const handler = createCorvusAcpServerRequestHandler(allowedServer)
      for (const toolCall of corvusCalls) {
        expect(handler('session/request_permission', { toolCall, options: PERM_OPTIONS })).toEqual({
          outcome: { outcome: 'selected', optionId: 'reject-once' },
        })
      }
    }
  })

  it('throws JSON-RPC -32601 for fs/*, terminal/*, and unsupported client callbacks', () => {
    const handler = createCorvusAcpServerRequestHandler('corvus')

    for (const method of ['fs/read_text_file', 'fs/write_text_file', 'terminal/create']) {
      let caught: unknown
      try {
        void handler(method, {})
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(JsonRpcError)
      if (!(caught instanceof JsonRpcError)) throw new Error('expected JsonRpcError')
      expect(caught.code).toBe(-32601)
      expect(caught.message).toContain('disabled by Corvus read-only sandbox')
    }

    let unsupported: unknown
    try {
      void handler('custom/callback', {})
    } catch (err) {
      unsupported = err
    }
    expect(unsupported).toBeInstanceOf(JsonRpcError)
    if (!(unsupported instanceof JsonRpcError)) throw new Error('expected JsonRpcError')
    expect(unsupported.code).toBe(-32601)
    expect(unsupported.message).toContain('Unsupported client method')
  })
})
