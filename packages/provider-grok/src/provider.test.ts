import { watch } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFakeJsonRpcCli, writeFakeNdjsonCli } from '@corvus/provider-testing/cli'
import { describeProviderContract, expectTerminalDone } from '@corvus/provider-testing/contract'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import { collect, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { GROK_MODELS } from './models.ts'
import { createGrokProvider } from './provider.ts'

describeProviderContract({
  id: 'grok',
  label: 'Grok CLI',
  create: createGrokProvider,
  writeSuccessCli: (dir) =>
    writeFakeJsonRpcCli(dir, 'grok-ok', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: { sessionId: 'grok-ok-1' } },
        'session/prompt': { result: { stopReason: 'end_turn' } },
      },
    }),
})

describe('createGrokProvider', () => {
  it('probes models dynamically via ACP initialize, skips probe when probe=false, and falls back on error', async () => {
    const dir = await tempDir('corvus-grok-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-grok-models', {
      startsFile,
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: true },
            _meta: {
              modelState: {
                currentModelId: 'grok-4.7',
                availableModels: [
                  {
                    modelId: 'grok-4.7',
                    name: 'Grok 4.7',
                    description: 'Frontier model',
                    _meta: {
                      reasoningEfforts: [{ value: 'xhigh' }, { value: 'low' }, { value: 'high' }],
                    },
                  },
                  {
                    modelId: 'grok-4.7-build-fast',
                    name: 'Grok 4.7 Fast',
                    _meta: { reasoningEfforts: [{ value: 'medium' }] },
                  },
                ],
              },
            },
          },
        },
      },
    })

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    const staticModels = await provider.listModels({ probe: false })
    expect(staticModels).toBe(GROK_MODELS)
    await expect(readFile(startsFile, 'utf8')).rejects.toThrow()

    const probed = await provider.listModels()
    expect(probed).toEqual([
      {
        id: 'default',
        label: 'Default · Grok 4.7',
        note: 'Your Grok CLI setting',
        resolved: 'grok-4.7',
        efforts: ['low', 'high', 'xhigh'],
      },
      {
        id: 'grok-4.7',
        label: 'Grok 4.7',
        note: 'Frontier model',
        efforts: ['low', 'high', 'xhigh'],
      },
      {
        id: 'grok-4.7-build-fast',
        label: 'Grok 4.7 Fast',
        efforts: ['medium'],
      },
    ])
    expect((await readFile(startsFile, 'utf8')).trim().split('\n')).toHaveLength(1)

    const broken = createGrokProvider({ mcp: TEST_MCP, bin: join(dir, 'missing'), workDir: dir })
    expect(await broken.listModels()).toBe(GROK_MODELS)
  })

  it('runs a full ACP turn with MCP wiring, tool permission gating, use_tool unwrapping, and streaming', async () => {
    const dir = await tempDir('corvus-grok-turn-')
    const workDir = join(dir, 'scratch')
    const logFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-grok', {
      traceFile: logFile,
      setupBody: `
const profileIdx = argv.indexOf('--agent-profile')
trace.profileText = profileIdx !== -1 && argv[profileIdx + 1] ? readFileSync(argv[profileIdx + 1], 'utf8') : ''
let promptReqId = null
let permStage = 0
`,
      handlerBody: `
if (msg.method) {
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
        _meta: { modelState: { currentModelId: 'grok-4.7', availableModels: [] } },
      },
    })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'grok-sess-1',
        models: { currentModelId: 'grok-4.7', availableModels: [] },
      },
    })
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
  } else if (msg.method === 'session/prompt') {
    promptReqId = msg.id
    send({
      jsonrpc: '2.0',
      id: 100,
      method: 'session/request_permission',
      params: {
        sessionId: 'grok-sess-1',
        toolCall: { toolCallId: 'tc_shell', kind: 'execute', title: 'bash' },
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'reject-once', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
    send({
      jsonrpc: '2.0',
      id: 101,
      method: 'session/request_permission',
      params: {
        sessionId: 'grok-sess-1',
        toolCall: {
          toolCallId: 'tc_mcp',
          kind: 'other',
          title: 'use_tool',
          _meta: { 'x.ai/tool': { name: 'use_tool' } },
          rawInput: { tool_name: 'corvus__search', arguments: { query: 'inode' } },
        },
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
          { optionId: 'reject-once', kind: 'reject_once', name: 'Reject' },
        ],
      },
    })
    send({
      jsonrpc: '2.0',
      id: 102,
      method: 'fs/write_text_file',
      params: { path: '/etc/passwd', content: 'nope' },
    })
  }
  return
}

trace.replies[msg.id] = msg.result ?? msg.error
permStage += 1
if (permStage === 3) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'grok-sess-1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_mcp',
        status: 'in_progress',
        title: 'use_tool',
        _meta: { 'x.ai/tool': { name: 'use_tool' } },
        rawInput: { tool_name: 'corvus__search', arguments: { query: 'inode' } },
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'grok-sess-1',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_mcp',
        status: 'completed',
        rawOutput: { type: 'MCP', output: { OkayOutput: 'sysprog:fs.c#L1-10' } },
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'grok-sess-1',
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Inodes are in sysprog:fs.c#L1-10.' },
      },
    },
  })
  saveTrace()
  send({ jsonrpc: '2.0', id: promptReqId, result: { stopReason: 'end_turn' } })
}
`,
    })

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    const events = await collect(
      provider.turn({
        prompt: 'Where are inodes defined?',
        system: 'You are Corvus.',
        history: [],
        model: 'grok-4.6',
        effort: 'medium',
        mcpEnv: { CORVUS_THREAD_ID: 'thr-1' },
      }),
    )

    const trace = JSON.parse(await readFile(logFile, 'utf8')) as {
      argv: string[]
      profileText: string
      cwd: string
      requests: { method: string; params: Record<string, unknown> }[]
      replies: Record<string, unknown>
    }

    expect(trace.cwd).toBe(workDir)
    expect(trace.argv).toContain('--tools')
    expect(trace.argv[trace.argv.indexOf('--tools') + 1]).toBe('')
    expect(trace.argv).toContain('--disable-web-search')
    expect(trace.argv).toContain('--no-memory')
    expect(trace.argv).toContain('--no-subagents')
    expect(trace.argv).toContain('--agent-profile')
    expect(trace.profileText).toContain('disallowedTools:')
    expect(trace.profileText).toContain('run_terminal_command')
    expect(trace.profileText).toContain('You are Corvus.')
    expect(trace.argv[trace.argv.indexOf('--model') + 1]).toBe('grok-4.6')
    expect(trace.argv[trace.argv.indexOf('--reasoning-effort') + 1]).toBe('medium')

    const newReq = trace.requests.find((r) => r.method === 'session/new')
    expect(newReq?.params.mcpServers).toEqual([
      {
        name: 'corvus',
        command: TEST_MCP.command,
        args: TEST_MCP.args,
        env: [
          { name: 'CORVUS_DATA_DIR', value: '/abs/corvus/data' },
          { name: 'CORVUS_THREAD_ID', value: 'thr-1' },
        ],
      },
    ])

    expect(trace.replies['100']).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject-once' },
    })
    expect(trace.replies['101']).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow-once' },
    })
    expect(trace.replies['102']).toMatchObject({ code: -32601 })

    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'grok-sess-1' },
      { type: 'model', model: 'grok-4.6' },
      { type: 'tool_call', id: 'tc_mcp', name: 'search', input: { query: 'inode' } },
      { type: 'tool_result', id: 'tc_mcp', output: 'sysprog:fs.c#L1-10', isError: false },
      { type: 'text', text: 'Inodes are in sysprog:fs.c#L1-10.' },
    ])
    expectTerminalDone(events, 'completed')
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )
  })

  it('resumes via session/resume when advertised, falls back to session/load, and tolerates set_model failure', async () => {
    const dir = await tempDir('corvus-grok-resume-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'trace.json')

    const resumeBin = await writeFakeJsonRpcCli(dir, 'fake-grok-resume', {
      traceFile,
      setupBody: `
const profileIdx = argv.indexOf('--agent-profile')
trace.profileText = profileIdx !== -1 && argv[profileIdx + 1] ? readFileSync(argv[profileIdx + 1], 'utf8') : ''
`,
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
            _meta: { modelState: { currentModelId: 'grok-4.7', availableModels: [] } },
          },
        },
        'session/resume': {
          result: { models: { currentModelId: 'grok-4.7', availableModels: [] } },
        },
        'session/set_model': { error: { code: -32601, message: 'Method not found' } },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                sessionId: 'grok-r1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'Resumed ok.' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    })

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: resumeBin, workDir })
    const resumed = await collect(
      provider.turn({
        prompt: 'Continue',
        system: '   ',
        history: [{ role: 'user', content: 'Earlier' }],
        model: 'grok-4.6',
        resume: 'grok-r1',
      }),
    )

    expect(resumed.slice(0, -1)).toEqual([
      { type: 'model', model: 'grok-4.7' },
      { type: 'text', text: 'Resumed ok.' },
    ])
    expectTerminalDone(resumed, 'completed')
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      profileText: string
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(trace.requests.map((r) => r.method)).toContain('session/resume')
    expect(trace.requests.map((r) => r.method)).not.toContain('session/load')
    expect(trace.requests.find((r) => r.method === 'session/prompt')?.params.prompt).toEqual([
      { type: 'text', text: 'Continue' },
    ])
    expect(trace.profileText).toContain('Use only Corvus MCP tools.')

    const loadTraceFile = join(dir, 'load-trace.json')
    const loadBin = await writeFakeJsonRpcCli(dir, 'fake-grok-load', {
      traceFile: loadTraceFile,
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } },
        'session/load': { result: {} },
        'session/prompt': { result: { stopReason: 'end_turn' } },
      },
    })
    const loaded = await collect(
      createGrokProvider({ mcp: TEST_MCP, bin: loadBin, workDir }).turn({
        prompt: 'Follow up',
        system: 'Sys',
        history: [],
        resume: 'grok-l1',
      }),
    )
    expectTerminalDone(loaded, 'completed')
    const loadTrace = JSON.parse(await readFile(loadTraceFile, 'utf8')) as {
      requests: { method: string }[]
    }
    expect(loadTrace.requests.map((r) => r.method)).toContain('session/load')
  })

  it('handles abort cancellation and non-zero process exit cleanly', async () => {
    const dir = await tempDir('corvus-grok-abort-')
    const workDir = join(dir, 'scratch')

    const hangingBin = await writeFakeJsonRpcCli(dir, 'grok-hang', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-sess' } })
} else if (msg.method === 'session/prompt') {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'hang-sess',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } },
    },
  })
}
`,
    })

    const abortController = new AbortController()
    const provider = createGrokProvider({ mcp: TEST_MCP, bin: hangingBin, workDir })
    const abortedEvents = []
    for await (const event of provider.turn({
      prompt: 'Hang forever',
      system: 'System',
      history: [],
      signal: abortController.signal,
    })) {
      abortedEvents.push(event)
      if (event.type === 'text') abortController.abort()
    }
    expectTerminalDone(abortedEvents, 'interrupted')
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )

    const crashBin = await writeFakeNdjsonCli(dir, 'grok-crash', {
      stderr: 'grok panic: auth expired\n',
      exitCode: 2,
    })
    const crashProvider = createGrokProvider({ mcp: TEST_MCP, bin: crashBin, workDir })
    const crashEvents = await collect(
      crashProvider.turn({ prompt: 'Crash', system: 'System', history: [] }),
    )
    expect(crashEvents).toHaveLength(1)
    const done = expectTerminalDone(crashEvents, 'failed')
    expect(done.error).toContain('auth expired')
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )
  })

  it('runs complete() over ACP with image blocks, no MCP servers, profile cleanup, and text accumulation', async () => {
    const dir = await tempDir('corvus-grok-complete-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'complete-trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-grok-complete', {
      traceFile,
      setupBody: `
const profileIdx = argv.indexOf('--agent-profile')
trace.profileText = profileIdx !== -1 && argv[profileIdx + 1] ? readFileSync(argv[profileIdx + 1], 'utf8') : ''
`,
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: {},
            _meta: { modelState: { currentModelId: 'grok-4.7', availableModels: [] } },
          },
        },
        'session/new': {
          result: {
            sessionId: 'grok-comp-1',
            models: { currentModelId: 'grok-4.7', availableModels: [] },
          },
        },
        'session/set_model': { result: {} },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                sessionId: 'grok-comp-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: '<page>\nClean ' },
                },
              },
            },
            {
              method: 'session/update',
              params: {
                sessionId: 'grok-comp-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'table.\n</page>' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn', costUsd: 0.004 },
        },
      },
    })

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    expect(typeof provider.complete).toBe('function')

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const result = await provider.complete?.({
      system: 'Repair page layout strictly.',
      text: 'The extracted table:',
      images: [{ mediaType: 'image/jpeg', data: jpegBytes }],
      model: 'grok-4.7-build-fast',
    })

    expect(result).toEqual({
      text: '<page>\nClean table.\n</page>',
      model: 'grok-4.7-build-fast',
      costUsd: 0.004,
    })

    const remainingFiles = await readdir(workDir)
    expect(remainingFiles.filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual([])

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      profileText: string
      cwd: string
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(trace.cwd).toBe(workDir)
    expect(trace.argv).toContain('--tools')
    expect(trace.argv[trace.argv.indexOf('--tools') + 1]).toBe('')
    expect(trace.argv[trace.argv.indexOf('--model') + 1]).toBe('grok-4.7-build-fast')
    expect(trace.profileText).toContain('Repair page layout strictly.')
    expect(trace.profileText).toContain('disallowedTools:')

    const initReq = trace.requests.find((r) => r.method === 'initialize')
    expect(initReq?.params._meta).toEqual({ clientType: 'extension' })

    const newReq = trace.requests.find((r) => r.method === 'session/new')
    expect(newReq?.params.mcpServers).toEqual([])

    const promptReq = trace.requests.find((r) => r.method === 'session/prompt')
    expect(promptReq?.params.prompt).toEqual([
      {
        type: 'image',
        mimeType: 'image/jpeg',
        data: Buffer.from(jpegBytes).toString('base64'),
      },
      { type: 'text', text: 'The extracted table:' },
    ])
  })

  it('surfaces non-zero exit / RPC errors and cleans up profile on complete() failure or abort', async () => {
    const dir = await tempDir('corvus-grok-complete-err-')
    const workDir = join(dir, 'scratch')

    const crashBin = await writeFakeNdjsonCli(dir, 'grok-complete-crash', {
      stderr: 'Insufficient credits on account\n',
      exitCode: 1,
    })
    const crashProvider = createGrokProvider({ mcp: TEST_MCP, bin: crashBin, workDir })
    await expect(crashProvider.complete?.({ system: 'Sys', text: 'Page' })).rejects.toThrow(
      /Grok CLI failed:.*Insufficient credits on account/,
    )
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )

    const readyFile = join(dir, 'complete-started')
    const hangBin = await writeFakeJsonRpcCli(dir, 'grok-complete-hang', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-c1' } })
} else if (msg.method === 'session/prompt') {
  writeFileSync(${JSON.stringify(readyFile)}, 'ready')
}
`,
    })
    const ac = new AbortController()
    const watcher = watch(dir, (_event, filename) => {
      if (filename === 'complete-started') ac.abort()
    })
    const hangProvider = createGrokProvider({ mcp: TEST_MCP, bin: hangBin, workDir })
    try {
      await expect(
        hangProvider.complete?.({ system: 'Sys', text: 'Page', signal: ac.signal }),
      ).rejects.toThrow('Cancelled')
    } finally {
      watcher.close()
    }
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )
  })
})
