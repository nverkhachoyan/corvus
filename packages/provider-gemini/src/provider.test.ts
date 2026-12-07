import { watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFakeJsonRpcCli, writeFakeNdjsonCli } from '@corvus/provider-testing/cli'
import { describeProviderContract, expectTerminalDone } from '@corvus/provider-testing/contract'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import { collect, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { GEMINI_MODELS } from './models.ts'
import { createGeminiProvider } from './provider.ts'

describeProviderContract({
  id: 'gemini',
  label: 'Antigravity',
  create: createGeminiProvider,
  writeSuccessCli: (dir) =>
    writeFakeJsonRpcCli(dir, 'gemini-ok', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: { sessionId: 'gem-ok-1' } },
        'session/prompt': { result: { stopReason: 'end_turn' } },
      },
    }),
})

describe('createGeminiProvider', () => {
  it('probes models via ACP session/new, skips probe when probe=false, and falls back on error', async () => {
    const dir = await tempDir('corvus-gemini-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-gemini-models', {
      startsFile,
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': {
          result: {
            sessionId: 'probe-1',
            models: {
              currentModelId: 'gemini-2.5-pro',
              availableModels: [
                { modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', description: 'Reasoning' },
                { modelId: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
              ],
            },
          },
        },
      },
    })

    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    expect(await provider.listModels({ probe: false })).toBe(GEMINI_MODELS)
    await expect(readFile(startsFile, 'utf8')).rejects.toThrow()

    const models = await provider.listModels()
    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · Gemini 2.5 Pro',
        note: 'Your Antigravity setting',
        resolved: 'gemini-2.5-pro',
      },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Reasoning' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    ])

    const broken = createGeminiProvider({ mcp: TEST_MCP, bin: join(dir, 'missing'), workDir: dir })
    expect(await broken.listModels()).toBe(GEMINI_MODELS)
  })

  it('wires MCP, enforces Gemini MCP permission gating, streams events, and suppresses replay on resume', async () => {
    const dir = await tempDir('corvus-gemini-turn-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-gemini', {
      traceFile,
      setupBody: `let promptId = null; let replyCount = 0`,
      handlerBody: `
if (msg.method) {
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'gem-sess-1',
        models: { currentModelId: 'gemini-2.5-flash', availableModels: [] },
      },
    })
  } else if (msg.method === 'session/load') {
    // History replay arriving during session/load must be suppressed by the adapter.
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'STALE REPLAY' } },
      },
    })
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { models: { currentModelId: 'gemini-2.5-flash', availableModels: [] } },
    })
  } else if (msg.method === 'session/prompt') {
    promptId = msg.id
    if (msg.params.sessionId === 'gem-resume-1') {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'gem-resume-1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fresh resumed answer.' } },
        },
      })
      saveTrace()
      send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })
      return
    }
    send({
      jsonrpc: '2.0',
      id: 50,
      method: 'session/request_permission',
      params: {
        toolCall: { toolCallId: 'edit-1', kind: 'edit', title: 'write_file' },
        options: [
          { optionId: 'proceed_once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'cancel', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
    send({
      jsonrpc: '2.0',
      id: 51,
      method: 'session/request_permission',
      params: {
        toolCall: {
          toolCallId: 'mcp-1',
          kind: 'read',
          title: 'mcp_corvus_read',
          _meta: { antigravity: { mcp: { server_name: 'corvus', tool_name: 'read' } } },
        },
        options: [
          { optionId: 'proceed_once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'cancel', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
    send({
      jsonrpc: '2.0',
      id: 52,
      method: 'session/request_permission',
      params: {
        toolCall: { toolCallId: 'mcp-2', kind: 'read', title: 'mcp_corvus_search' },
        options: [
          { optionId: 'proceed_once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'cancel', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
  }
  return
}

trace.replies[msg.id] = msg.result ?? msg.error
replyCount += 1
if (replyCount === 3) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'gem-sess-1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'mcp-1',
        status: 'in_progress',
        _meta: { antigravity: { mcp: { server_name: 'corvus', tool_name: 'read' } } },
        rawInput: { ref: 'notes:ch1.md' },
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'gem-sess-1',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'mcp-1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: '1: # Chapter 1' } }],
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'gem-sess-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Chapter 1 covers syscalls.' } },
    },
  })
  saveTrace()
  send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })
}
`,
    })

    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    const events = await collect(
      provider.turn({
        prompt: 'What is in chapter 1?',
        system: 'You are Corvus.',
        history: [],
        model: 'gemini-2.5-flash',
        mcpEnv: { CORVUS_THREAD_ID: 'thr-2' },
      }),
    )

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      cwd: string
      replies: Record<string, unknown>
    }
    expect(trace.cwd).toBe(workDir)
    expect(trace.argv).toEqual(['acp'])
    expect(trace.replies['50']).toEqual({ outcome: { outcome: 'selected', optionId: 'cancel' } })
    expect(trace.replies['51']).toEqual({
      outcome: { outcome: 'selected', optionId: 'proceed_once' },
    })
    expect(trace.replies['52']).toEqual({
      outcome: { outcome: 'selected', optionId: 'proceed_once' },
    })

    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'gem-sess-1' },
      { type: 'model', model: 'gemini-2.5-flash' },
      { type: 'tool_call', id: 'mcp-1', name: 'read', input: { ref: 'notes:ch1.md' } },
      { type: 'tool_result', id: 'mcp-1', output: '1: # Chapter 1', isError: false },
      { type: 'text', text: 'Chapter 1 covers syscalls.' },
    ])
    expectTerminalDone(events, 'completed')

    const resumed = await collect(
      provider.turn({
        prompt: 'Follow up',
        system: 'You are Corvus.',
        history: [{ role: 'user', content: 'Old' }],
        resume: 'gem-resume-1',
      }),
    )
    const texts = resumed.filter((e) => e.type === 'text').map((e) => e.text)
    expect(texts).toEqual(['Fresh resumed answer.'])
    expect(resumed.some((e) => e.type === 'session')).toBe(false)
  })

  it('handles abort and non-zero exit cleanly', async () => {
    const dir = await tempDir('corvus-gemini-abort-')
    const hangBin = await writeFakeJsonRpcCli(dir, 'gemini-hang', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-1' } })
} else if (msg.method === 'session/prompt') {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'hang-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } },
    },
  })
}
`,
    })

    const ac = new AbortController()
    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    const events = []
    for await (const event of provider.turn({
      prompt: 'Wait',
      system: 'Sys',
      history: [],
      signal: ac.signal,
    })) {
      events.push(event)
      if (event.type === 'text') ac.abort()
    }
    expectTerminalDone(events, 'interrupted')

    const failBin = await writeFakeNdjsonCli(dir, 'gemini-fail', {
      stderr: 'gemini auth required\n',
      exitCode: 1,
    })
    const failProvider = createGeminiProvider({ mcp: TEST_MCP, bin: failBin, workDir: dir })
    const failEvents = await collect(
      failProvider.turn({ prompt: 'Hi', system: 'Sys', history: [] }),
    )
    expect(failEvents).toHaveLength(1)
    const done = expectTerminalDone(failEvents, 'failed')
    expect(done.error).toContain('gemini auth required')
  })

  it('runs complete() over ACP with image blocks, no MCP servers, streamed text accumulation, and tool rejection', async () => {
    const dir = await tempDir('corvus-gemini-complete-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'complete-trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-gemini-complete', {
      traceFile,
      setupBody: `let promptId = null`,
      handlerBody: `
if (msg.method) {
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'gem-comp-1',
        models: { currentModelId: 'gemini-2.5-flash', availableModels: [] },
      },
    })
  } else if (msg.method === 'session/prompt') {
    promptId = msg.id
    // Even a corvus-named tool call must be rejected in complete() mode.
    send({
      jsonrpc: '2.0',
      id: 77,
      method: 'session/request_permission',
      params: {
        toolCall: {
          toolCallId: 'rogue-1',
          kind: 'other',
          title: 'corvus:read',
          _meta: { 'gemini-cli': { mcp: { server_name: 'corvus', tool_name: 'read' } } },
        },
        options: [
          { optionId: 'proceed_once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'cancel', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
  }
  return
}

trace.permReply = msg.result ?? msg.error
send({
  jsonrpc: '2.0',
  method: 'session/update',
  params: {
    sessionId: 'gem-comp-1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '<page>\\nFixed ' } },
  },
})
send({
  jsonrpc: '2.0',
  method: 'session/update',
  params: {
    sessionId: 'gem-comp-1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'layout.\\n</page>' } },
  },
})
saveTrace()
send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })
`,
    })

    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    expect(typeof provider.complete).toBe('function')

    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const result = await provider.complete?.({
      system: 'Repair page layout.',
      text: 'Extracted page markdown.',
      images: [{ mediaType: 'image/png', data: imgBytes }],
      model: 'gemini-2.5-flash',
    })

    expect(result).toEqual({
      text: '<page>\nFixed layout.\n</page>',
      model: 'gemini-2.5-flash',
      costUsd: null,
    })

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      cwd: string
      requests: { method: string; params: Record<string, unknown> }[]
      permReply: unknown
    }
    expect(trace.cwd).toBe(workDir)
    expect(trace.argv).toEqual(['acp'])

    const newReq = trace.requests.find((r) => r.method === 'session/new')
    expect(newReq?.params.mcpServers).toEqual([])

    const promptReq = trace.requests.find((r) => r.method === 'session/prompt')
    expect(promptReq?.params.prompt).toEqual([
      {
        type: 'image',
        mimeType: 'image/png',
        data: Buffer.from(imgBytes).toString('base64'),
      },
      {
        type: 'text',
        text: 'System instructions (follow strictly):\nRepair page layout.\n\n---\n\nExtracted page markdown.',
      },
    ])
    expect(trace.permReply).toEqual({ outcome: { outcome: 'selected', optionId: 'cancel' } })
  })

  it('surfaces ACP quota/process errors and respects AbortSignal in complete()', async () => {
    const dir = await tempDir('corvus-gemini-complete-err-')

    const quotaBin = await writeFakeJsonRpcCli(dir, 'gemini-quota', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: { sessionId: 'q-1' } },
        'session/prompt': {
          error: { code: 429, message: 'Resource exhausted: quota exceeded (429)' },
        },
      },
    })
    const quotaProvider = createGeminiProvider({ mcp: TEST_MCP, bin: quotaBin, workDir: dir })
    await expect(quotaProvider.complete?.({ system: 'Sys', text: 'Page' })).rejects.toThrow(
      /Antigravity failed:.*quota exceeded \(429\)/,
    )

    const readyFile = join(dir, 'complete-started')
    const hangBin = await writeFakeJsonRpcCli(dir, 'gemini-complete-hang', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'h-1' } })
} else if (msg.method === 'session/prompt') {
  writeFileSync(${JSON.stringify(readyFile)}, 'ready')
}
`,
    })
    const ac = new AbortController()
    const watcher = watch(dir, (_event, filename) => {
      if (filename === 'complete-started') ac.abort()
    })
    const hangProvider = createGeminiProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    try {
      await expect(
        hangProvider.complete?.({ system: 'Sys', text: 'Page', signal: ac.signal }),
      ).rejects.toThrow('Cancelled')
    } finally {
      watcher.close()
    }
  })

  it('probes models and efforts from ACP configOptions and applies model/effort on turn', async () => {
    const dir = await tempDir('corvus-antigravity-config-')
    const traceFile = join(dir, 'config-trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-agy-config', {
      traceFile,
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': {
          result: {
            sessionId: 'agy-cfg-1',
            configOptions: [
              {
                id: 'model',
                category: 'model',
                currentValue: 'gemini-3.8-flash',
                options: [
                  { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Fast' },
                  { value: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' },
                ],
              },
              {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'medium',
                options: [
                  { value: 'high', name: 'High' },
                  { value: 'low', name: 'Low' },
                  { value: 'medium', name: 'Medium' },
                ],
              },
            ],
          },
        },
        'session/set_model': { error: { code: -32601, message: 'Method not found' } },
        'session/set_config_option': { result: { configOptions: [] } },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                sessionId: 'agy-cfg-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'Done.' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    })

    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const models = await provider.listModels()
    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · Gemini 3.8 Flash',
        note: 'Your Antigravity setting',
        resolved: 'gemini-3.8-flash',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash',
        note: 'Fast',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'gemini-3.1-pro',
        label: 'Gemini 3.1 Pro',
        efforts: ['low', 'medium', 'high'],
      },
    ])

    const events = await collect(
      provider.turn({
        prompt: 'Summarize',
        system: 'Sys',
        history: [],
        model: 'gemini-3.1-pro',
        effort: 'high',
      }),
    )
    expect(events).toContainEqual({ type: 'model', model: 'gemini-3.1-pro' })
    expectTerminalDone(events, 'completed')

    const { requests } = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(requests).toContainEqual({
      method: 'session/set_config_option',
      params: { sessionId: 'agy-cfg-1', configId: 'model', value: 'gemini-3.1-pro' },
    })
    expect(requests).toContainEqual({
      method: 'session/set_config_option',
      params: { sessionId: 'agy-cfg-1', configId: 'thought_level', value: 'high' },
    })
  })

  it('collapses effort-suffixed models into one option with efforts and resolves variants on turn', async () => {
    const dir = await tempDir('corvus-antigravity-efforts-')
    const traceFile = join(dir, 'efforts-trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-agy-efforts', {
      traceFile,
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': {
          result: {
            sessionId: 'agy-eff-1',
            models: {
              currentModelId: 'neon-high',
              availableModels: [
                { modelId: 'h-xhigh', name: 'Gemini 4 Hydrogen (XHigh)' },
                { modelId: 'h-med', name: 'Gemini 4 Hydrogen (Medium)' },
                { modelId: 'h-low', name: 'Gemini 4 Hydrogen (Low)' },
                { modelId: 'orch-neon', name: 'Orchestrator (Neon)' },
                { modelId: 'orch-carbon', name: 'Orchestrator (Carbon)' },
                { modelId: 'opus-low', name: 'Claude Opus 5.5 (Low)' },
                { modelId: 'opus-med', name: 'Claude Opus 5.5 (Medium)' },
                { modelId: 'opus-high', name: 'Claude Opus 5.5 (High)' },
                { modelId: 'neon-low', name: 'Gemini 4 Neon (Low)' },
                { modelId: 'neon-med', name: 'Gemini 4 Neon (Medium)' },
                { modelId: 'neon-high', name: 'Gemini 4 Neon (High)' },
              ],
            },
            configOptions: [
              {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'medium',
                options: [
                  { value: 'low', name: 'Low' },
                  { value: 'medium', name: 'Medium' },
                  { value: 'high', name: 'High' },
                  { value: 'xhigh', name: 'XHigh' },
                ],
              },
            ],
          },
        },
        'session/set_model': { result: {} },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                sessionId: 'agy-eff-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'Ok.' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    })

    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const models = await provider.listModels()
    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · Gemini 4 Neon',
        note: 'Your Antigravity setting',
        resolved: 'neon-med',
        efforts: ['low', 'medium', 'high'],
      },
      { id: 'h-med', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'xhigh'] },
      { id: 'orch-neon', label: 'Orchestrator (Neon)' },
      { id: 'orch-carbon', label: 'Orchestrator (Carbon)' },
      { id: 'opus-med', label: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
      { id: 'neon-med', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high'] },
    ])

    const events = await collect(
      provider.turn({
        prompt: 'Hi',
        system: 'Sys',
        history: [],
        model: 'h-med',
        effort: 'xhigh',
      }),
    )
    expect(events).toContainEqual({ type: 'model', model: 'h-med' })
    const { requests } = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(requests).toContainEqual({
      method: 'session/set_model',
      params: { sessionId: 'agy-eff-1', modelId: 'h-xhigh' },
    })
    expect(requests.some((r) => r.method === 'session/set_config_option')).toBe(false)

    const defaultEvents = await collect(
      provider.turn({
        prompt: 'Hi again',
        system: 'Sys',
        history: [],
        model: 'default',
        effort: 'low',
      }),
    )
    expect(defaultEvents).toContainEqual({ type: 'model', model: 'neon-med' })
    const { requests: defaultReqs } = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(defaultReqs).toContainEqual({
      method: 'session/set_model',
      params: { sessionId: 'agy-eff-1', modelId: 'neon-low' },
    })
  })

  it('probes models from initialize._meta.modelState and attaches shared thought_level efforts to session.models', async () => {
    const dir = await tempDir('corvus-gemini-probe-variants-')

    const initMetaBin = await writeFakeJsonRpcCli(dir, 'fake-agy-init-meta', {
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: {},
            _meta: {
              modelState: {
                currentModelId: 'gemini-3-pro',
                availableModels: [{ modelId: 'gemini-3-pro', name: 'Gemini 3 Pro' }],
              },
            },
          },
        },
      },
    })
    const fromInit = await createGeminiProvider({
      mcp: TEST_MCP,
      bin: initMetaBin,
      workDir: dir,
    }).listModels()
    expect(fromInit).toEqual([
      {
        id: 'default',
        label: 'Default · Gemini 3 Pro',
        note: 'Your Antigravity setting',
        resolved: 'gemini-3-pro',
      },
      { id: 'gemini-3-pro', label: 'Gemini 3 Pro' },
    ])

    const sharedEffortBin = await writeFakeJsonRpcCli(dir, 'fake-agy-shared-efforts', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': {
          result: {
            sessionId: 'probe-eff-1',
            models: {
              currentModelId: 'gemini-2.5-pro',
              availableModels: [
                { modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
                { modelId: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
              ],
            },
            configOptions: [
              {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'medium',
                options: [
                  { value: 'low', name: 'Low' },
                  { value: 'high', name: 'High' },
                ],
              },
            ],
          },
        },
      },
    })
    const withEfforts = await createGeminiProvider({
      mcp: TEST_MCP,
      bin: sharedEffortBin,
      workDir: dir,
    }).listModels()
    expect(withEfforts).toEqual([
      {
        id: 'default',
        label: 'Default · Gemini 2.5 Pro',
        note: 'Your Antigravity setting',
        resolved: 'gemini-2.5-pro',
        efforts: ['low', 'high'],
      },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', efforts: ['low', 'high'] },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', efforts: ['low', 'high'] },
    ])
  })
})
