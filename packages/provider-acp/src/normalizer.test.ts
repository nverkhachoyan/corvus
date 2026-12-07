import { describe, expect, it } from 'vitest'
import { createAcpUpdateNormalizer } from './normalizer.ts'

describe('createAcpUpdateNormalizer', () => {
  it('ignores non-session/update notifications, malformed params, and empty chunks', () => {
    const normalizer = createAcpUpdateNormalizer()

    expect(normalizer.handleNotification('other/event', { update: {} })).toEqual([])
    expect(normalizer.handleNotification('session/update', null)).toEqual([])
    expect(
      normalizer.handleNotification('session/update', {
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' } },
      }),
    ).toEqual([])
    expect(
      normalizer.handleNotification('session/update', {
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'image', data: 'abc' } },
      }),
    ).toEqual([])
    expect(
      normalizer.handleNotification('session/update', {
        update: { sessionUpdate: 'unknown_kind' },
      }),
    ).toEqual([])
  })

  it('normalizes text and thinking chunks from both nested and flat update shapes', () => {
    const normalizer = createAcpUpdateNormalizer()

    expect(
      normalizer.handleNotification('session/update', {
        sessionId: 's1',
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Plan.' } },
      }),
    ).toEqual([{ type: 'thinking', text: 'Plan.' }])

    expect(
      normalizer.handleNotification('session/update', {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Answer.' },
      }),
    ).toEqual([{ type: 'text', text: 'Answer.' }])
  })

  it('unwraps Grok use_tool calls across arguments/input/tool_input and MCP result wrappers', () => {
    const normalizer = createAcpUpdateNormalizer()

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grok-1',
          status: 'in_progress',
          _meta: { 'x.ai/tool': { name: 'use_tool' } },
          rawInput: { tool_name: 'corvus__search', arguments: { query: 'statx' } },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 'grok-1', name: 'search', input: { query: 'statx' } }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grok-2',
          _meta: { 'x.ai/tool': { name: 'use_tool' } },
          rawInput: { tool_name: 'corvus__read', input: { ref: 'notes:a.md' } },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 'grok-2', name: 'read', input: { ref: 'notes:a.md' } }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grok-3',
          _meta: { 'x.ai/tool': { name: 'use_tool' } },
          rawInput: { tool_name: 'corvus__list', tool_input: { ref: 'notes:' } },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 'grok-3', name: 'list', input: { ref: 'notes:' } }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grok-4',
          _meta: { 'x.ai/tool': { name: 'use_tool' } },
          rawInput: { tool_name: 'corvus__sources' },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 'grok-4', name: 'sources', input: {} }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'grok-1',
          status: 'completed',
          rawOutput: { type: 'MCP', output: { OkayOutput: 'matched' } },
        },
      }),
    ).toEqual([{ type: 'tool_result', id: 'grok-1', output: 'matched', isError: false }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'grok-2',
          status: 'completed',
          rawOutput: { type: 'MCP', output: { Error: 'not found' } },
        },
      }),
    ).toEqual([{ type: 'tool_result', id: 'grok-2', output: 'not found', isError: true }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'grok-3',
          status: 'failed',
          rawOutput: { type: 'MCP', output: { OkayOutput: 'partial' } },
        },
      }),
    ).toEqual([{ type: 'tool_result', id: 'grok-3', output: 'partial', isError: true }])
  })

  it('extracts tool names from antigravity, gemini-cli, generic mcp _meta, and fallbacks', () => {
    const normalizer = createAcpUpdateNormalizer()

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't-agy',
          _meta: { antigravity: { mcp: { tool_name: 'mcp_corvus_read' } } },
          rawInput: { ref: 'book:ch1.md' },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-agy', name: 'read', input: { ref: 'book:ch1.md' } }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't-gem',
          _meta: { 'gemini-cli': { mcp: { toolName: 'corvus:search' } } },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-gem', name: 'search', input: {} }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't-mcp',
          _meta: { mcp: { tool_name: 'mcp__corvus__book_toc' } },
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-mcp', name: 'book_toc', input: {} }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't-name',
          name: 'mcp_corvus_recent_changes',
          title: 'Run mcp_corvus_recent_changes',
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-name', name: 'recent_changes', input: {} }])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 't-title',
          title: 'corvus.sources',
        },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-title', name: 'sources', input: {} }])

    expect(
      normalizer.handleNotification('session/update', {
        update: { sessionUpdate: 'tool_call', toolCallId: 't-anon' },
      }),
    ).toEqual([{ type: 'tool_call', id: 't-anon', name: 'tool', input: {} }])
  })

  it('deduplicates calls/results, handles one-shot completed updates, and prefers content over rawOutput', () => {
    const normalizer = createAcpUpdateNormalizer()

    expect(
      normalizer.handleNotification('session/update', {
        update: { sessionUpdate: 'tool_call', toolCallId: '' },
      }),
    ).toEqual([])

    const combined = normalizer.handleNotification('session/update', {
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'one-shot',
        name: 'corvus:read',
        rawInput: { ref: 'notes:x.md' },
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'from content' } }],
        rawOutput: 'from rawOutput',
      },
    })
    expect(combined).toEqual([
      { type: 'tool_call', id: 'one-shot', name: 'read', input: { ref: 'notes:x.md' } },
      { type: 'tool_result', id: 'one-shot', output: 'from content', isError: false },
    ])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'one-shot',
          status: 'completed',
          rawOutput: 'duplicate',
        },
      }),
    ).toEqual([])

    expect(
      normalizer.handleNotification('session/update', {
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'err-call',
          name: 'corvus:read',
          status: 'error',
          rawOutput: 'permission denied',
        },
      }),
    ).toEqual([
      { type: 'tool_call', id: 'err-call', name: 'read', input: {} },
      { type: 'tool_result', id: 'err-call', output: 'permission denied', isError: true },
    ])
  })

  it('normalizes Antigravity tool_call lifecycle identified by name without _meta', () => {
    const normalizer = createAcpUpdateNormalizer()
    const baseCall = {
      sessionUpdate: 'tool_call',
      toolCallId: 'call_10023789135128874034',
      name: 'mcp_corvus_recent_changes',
      args: { limit: 20, toolSummary: 'Recent git commits' },
      kind: 'other',
      title: 'Run mcp_corvus_recent_changes',
      rawInput: { limit: 20, toolSummary: 'Recent git commits' },
    }

    expect(
      normalizer.handleNotification('session/update', {
        sessionId: 'sess-1',
        update: { ...baseCall, status: 'in_progress' },
      }),
    ).toEqual([
      {
        type: 'tool_call',
        id: 'call_10023789135128874034',
        name: 'recent_changes',
        input: { limit: 20, toolSummary: 'Recent git commits' },
      },
    ])

    expect(
      normalizer.handleNotification('session/update', {
        sessionId: 'sess-1',
        update: {
          ...baseCall,
          status: 'completed',
          rawOutput: '37a799f tokenizer: add control operators',
          content: [
            {
              type: 'content',
              content: { type: 'text', text: '37a799f tokenizer: add control operators' },
            },
          ],
        },
      }),
    ).toEqual([
      {
        type: 'tool_result',
        id: 'call_10023789135128874034',
        output: '37a799f tokenizer: add control operators',
        isError: false,
      },
    ])
  })
})
