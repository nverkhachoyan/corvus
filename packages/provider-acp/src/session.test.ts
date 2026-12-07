import type { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFakeJsonRpcCli, writeFakeNdjsonCli } from '@corvus/provider-testing/cli'
import { expectTerminalDone } from '@corvus/provider-testing/contract'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import type { ChatEvent } from '@corvus/shared/chat'
import { collect, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { applyAcpModelAndEffort } from './models.ts'
import { acpComplete, acpTurn, extractAcpSessionModel } from './session.ts'

const noopApplyModel = async () => undefined

describe('extractAcpSessionModel', () => {
  it('prefers sessionResult.models, then initResult._meta.modelState, then non-default requestedModel', () => {
    expect(
      extractAcpSessionModel(
        { models: { currentModelId: 'from-session' } },
        { _meta: { modelState: { currentModelId: 'from-init' } } },
        'requested',
      ),
    ).toBe('from-session')

    expect(
      extractAcpSessionModel(
        {},
        { _meta: { modelState: { currentModelId: 'from-init' } } },
        'requested',
      ),
    ).toBe('from-init')

    expect(extractAcpSessionModel({}, {}, 'requested')).toBe('requested')
    expect(extractAcpSessionModel({}, {}, 'default')).toBeUndefined()
    expect(extractAcpSessionModel(null, null, undefined)).toBeUndefined()
  })
})

describe('acpTurn', () => {
  it('runs initialize -> session/new -> applyModel -> session/prompt -> done and runs prepare cleanup', async () => {
    const dir = await tempDir('corvus-acp-turn-ok-')
    const traceFile = join(dir, 'trace.json')
    let cleanedUp = false

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-acp-ok', {
      traceFile,
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: {},
            _meta: { modelState: { currentModelId: 'base-model', availableModels: [] } },
          },
        },
        'session/new': {
          result: {
            sessionId: 'sess-1',
            models: { currentModelId: 'base-model', availableModels: [] },
          },
        },
        'session/set_model': { result: {} },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                sessionId: 'sess-1',
                update: {
                  sessionUpdate: 'agent_thought_chunk',
                  content: { type: 'text', text: 'Checking notes.' },
                },
              },
            },
            {
              method: 'session/update',
              params: {
                sessionId: 'sess-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'Hello world.' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    })

    const events = await collect(
      acpTurn(
        {
          label: 'Test ACP',
          bin: fakeBin,
          workDir: dir,
          mcp: TEST_MCP,
          initMeta: { clientType: 'corvus-test' },
          prepare: async () => ({
            args: ['--from-prepare'],
            cleanup: async () => {
              cleanedUp = true
            },
          }),
          applyModel: ({
            client,
            sessionId,
            initResult,
            sessionResult,
            model,
            effort,
            timeoutMs,
          }) =>
            applyAcpModelAndEffort({
              client,
              sessionId,
              sessionResult,
              model,
              effort,
              currentModel: extractAcpSessionModel(sessionResult, initResult, model),
              timeoutMs,
            }),
          formatPrompt: (input, isResume) =>
            isResume ? input.prompt : `CUSTOM:${input.system}:${input.prompt}`,
        },
        {
          prompt: 'Hi',
          system: 'Sys',
          history: [],
          model: 'next-model',
          mcpEnv: { CORVUS_THREAD_ID: 'thr-9' },
        },
      ),
    )

    expect(cleanedUp).toBe(true)
    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'sess-1' },
      { type: 'model', model: 'next-model' },
      { type: 'thinking', text: 'Checking notes.' },
      { type: 'text', text: 'Hello world.' },
    ])
    expectTerminalDone(events, 'completed')

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      requests: { method: string; params: Record<string, unknown> }[]
    }
    expect(trace.argv).toEqual(['--from-prepare'])
    expect(trace.requests.find((r) => r.method === 'initialize')?.params._meta).toEqual({
      clientType: 'corvus-test',
    })
    expect(trace.requests.find((r) => r.method === 'session/prompt')?.params.prompt).toEqual([
      { type: 'text', text: 'CUSTOM:Sys:Hi' },
    ])
  })

  it('selects session/load vs session/resume per resumeMethod and suppresses replay notifications', async () => {
    const dir = await tempDir('corvus-acp-resume-')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-acp-resume', {
      traceFile,
      methods: {
        initialize: {
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
          },
        },
        'session/load': {
          notifications: [
            {
              method: 'session/update',
              params: {
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'STALE' },
                },
              },
            },
          ],
          result: {},
        },
        'session/resume': {
          notifications: [
            {
              method: 'session/update',
              params: {
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'STALE' },
                },
              },
            },
          ],
          result: {},
        },
        'session/prompt': {
          notifications: [
            {
              method: 'session/update',
              params: {
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: 'Fresh' },
                },
              },
            },
          ],
          result: { stopReason: 'end_turn' },
        },
      },
    })

    const loadEvents = await collect(
      acpTurn(
        {
          label: 'LoadOnly',
          bin: fakeBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Follow up', system: 'Sys', history: [], resume: 'prev-1' },
      ),
    )
    expect(loadEvents.slice(0, -1)).toEqual([{ type: 'text', text: 'Fresh' }])
    expectTerminalDone(loadEvents, 'completed')
    const loadTrace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string }[]
    }
    expect(loadTrace.requests.map((r) => r.method)).toContain('session/load')
    expect(loadTrace.requests.map((r) => r.method)).not.toContain('session/resume')

    const autoEvents = await collect(
      acpTurn(
        {
          label: 'AutoResume',
          bin: fakeBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          resumeMethod: 'auto',
          applyModel: noopApplyModel,
        },
        { prompt: 'Follow up', system: 'Sys', history: [], resume: 'prev-2' },
      ),
    )
    expect(autoEvents.slice(0, -1)).toEqual([{ type: 'text', text: 'Fresh' }])
    expectTerminalDone(autoEvents, 'completed')
    const autoTrace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string }[]
    }
    expect(autoTrace.requests.map((r) => r.method)).toContain('session/resume')
    expect(autoTrace.requests.map((r) => r.method)).not.toContain('session/load')
  })

  it('normalizes failed resume errors (not-found message and -32602) and missing sessionId', async () => {
    const dir = await tempDir('corvus-acp-resume-err-')

    const notFoundBin = await writeFakeJsonRpcCli(dir, 'fake-not-found', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/load': { error: { code: -32000, message: 'Session does not exist' } },
      },
    })
    const notFoundEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: notFoundBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [], resume: 'gone-1' },
      ),
    )
    expect(expectTerminalDone(notFoundEvents, 'failed').error).toContain(
      "Session 'gone-1' not found: Session does not exist",
    )

    const invalidParamsBin = await writeFakeJsonRpcCli(dir, 'fake-32602', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/load': { error: { code: -32602, message: 'Invalid params' } },
      },
    })
    const invalidParamsEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: invalidParamsBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [], resume: 'gone-2' },
      ),
    )
    expect(expectTerminalDone(invalidParamsEvents, 'failed').error).toContain(
      "Session 'gone-2' not found: Invalid params",
    )

    const noIdBin = await writeFakeJsonRpcCli(dir, 'fake-no-id', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: {} },
      },
    })
    const noIdEvents = await collect(
      acpTurn(
        {
          label: 'MyHarness',
          bin: noIdBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [] },
      ),
    )
    expect(expectTerminalDone(noIdEvents, 'failed').error).toContain(
      'MyHarness ACP session/new returned no sessionId',
    )
  })

  it('handles pre-abort, mid-turn abort with cancelMeta, and stopReason=cancelled deterministically', async () => {
    const dir = await tempDir('corvus-acp-abort-')

    const preAborted = new AbortController()
    preAborted.abort()
    const preEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: join(dir, 'unused'),
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [], signal: preAborted.signal },
      ),
    )
    expect(preEvents).toEqual([{ type: 'done', status: 'interrupted', durationMs: 0 }])

    const midAbortBin = await writeFakeJsonRpcCli(dir, 'fake-mid-abort', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'abort-sess' } })
} else if (msg.method === 'session/prompt') {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'abort-sess',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } },
    },
  })
}
`,
    })

    const ac = new AbortController()
    let cleanedUp = false
    const midEvents = []
    for await (const event of acpTurn(
      {
        label: 'Test',
        bin: midAbortBin,
        args: [],
        workDir: dir,
        mcp: TEST_MCP,
        cancelMeta: { cancelTrigger: 'ctrl_c' },
        applyModel: noopApplyModel,
        prepare: async () => ({
          cleanup: async () => {
            cleanedUp = true
          },
        }),
      },
      { prompt: 'Wait', system: 'Sys', history: [], signal: ac.signal },
    )) {
      midEvents.push(event)
      if (event.type === 'text') {
        ac.abort()
      }
    }
    expect(cleanedUp).toBe(true)
    expectTerminalDone(midEvents, 'interrupted')

    const cancelledBin = await writeFakeJsonRpcCli(dir, 'fake-cancelled', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: { sessionId: 'cancel-1' } },
        'session/prompt': { result: { stopReason: 'cancelled' } },
      },
    })
    const cancelledEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: cancelledBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Stop', system: 'Sys', history: [] },
      ),
    )
    expectTerminalDone(cancelledEvents, 'interrupted')
  })

  describe('when aborted before the prompt is sent', () => {
    async function turnAborting(at: 'prepare' | 'set_model' | 'applyModel') {
      const dir = await tempDir('corvus-acp-early-abort-')
      const bin = await writeFakeJsonRpcCli(dir, 'fake-acp', {
        methods: {
          initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
          'session/new': { result: { sessionId: 'early-abort' } },
          'session/set_model': 'ignore',
          'session/prompt': { result: { stopReason: 'end_turn' } },
        },
      })
      const ac = new AbortController()
      const events: ChatEvent[] = []
      for await (const event of acpTurn(
        {
          label: 'Test',
          bin,
          workDir: dir,
          mcp: TEST_MCP,
          prepare: async () => {
            if (at === 'prepare') ac.abort()
            return {}
          },
          applyModel: ({ client, sessionId, sessionResult, model, timeoutMs }) => {
            if (at === 'applyModel') ac.abort()
            return at === 'set_model'
              ? applyAcpModelAndEffort({ client, sessionId, sessionResult, model, timeoutMs })
              : noopApplyModel()
          },
        },
        { prompt: 'Hi', system: 'Sys', history: [], model: 'next-model', signal: ac.signal },
      )) {
        events.push(event)
        if (at === 'set_model' && event.type === 'session') ac.abort()
      }
      return events
    }

    it.each(['prepare', 'set_model', 'applyModel'] as const)(
      'ends with a single interrupted done event (%s)',
      async (at) => {
        expectTerminalDone(await turnAborting(at), 'interrupted')
      },
    )
  })

  it('handles workDir failure, prepare failure, synchronous spawn failure with cleanup, and crash with stderr', async () => {
    const dir = await tempDir('corvus-acp-errors-')
    const fileAsDir = join(dir, 'not-a-dir')
    await writeFile(fileAsDir, 'x', 'utf8')

    const badDirEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: 'unused',
          args: [],
          workDir: fileAsDir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [] },
      ),
    )
    expect(expectTerminalDone(badDirEvents, 'failed').error).toContain(
      `Failed to create workDir '${fileAsDir}'`,
    )

    const prepFailEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: 'unused',
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
          prepare: async () => {
            throw new Error('profile write failed')
          },
        },
        { prompt: 'Hi', system: 'Sys', history: [] },
      ),
    )
    expect(expectTerminalDone(prepFailEvents, 'failed').error).toBe('profile write failed')

    let spawnCleanupRan = false
    const syncThrowSpawn: typeof spawn = () => {
      throw new Error('EACCES spawn denied')
    }
    const spawnFailEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: '/no/exec',
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          spawnFn: syncThrowSpawn,
          applyModel: noopApplyModel,
          prepare: async () => ({
            cleanup: async () => {
              spawnCleanupRan = true
            },
          }),
        },
        { prompt: 'Hi', system: 'Sys', history: [] },
      ),
    )
    expect(spawnCleanupRan).toBe(true)
    expect(expectTerminalDone(spawnFailEvents, 'failed').error).toContain(
      "Failed to start '/no/exec': EACCES spawn denied",
    )

    const crashBin = await writeFakeNdjsonCli(dir, 'fake-crash', {
      stderr: ['fatal: token expired'],
      exitCode: 2,
    })
    const crashEvents = await collect(
      acpTurn(
        {
          label: 'Test',
          bin: crashBin,
          args: [],
          workDir: dir,
          mcp: TEST_MCP,
          applyModel: noopApplyModel,
        },
        { prompt: 'Hi', system: 'Sys', history: [] },
      ),
    )
    const crashDone = expectTerminalDone(crashEvents, 'failed')
    expect(crashDone.error).toContain('fatal: token expired')
  })
})

describe('acpComplete', () => {
  it('streams text, encodes images, inlines system when configured, rejects all tools, and extracts costUsd', async () => {
    const dir = await tempDir('corvus-acp-complete-ok-')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-complete', {
      traceFile,
      setupBody: `let promptId = null`,
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({
    jsonrpc: '2.0',
    id: msg.id,
    result: { sessionId: 'comp-1', models: { currentModelId: 'm1', availableModels: [] } },
  })
} else if (msg.method === 'session/prompt') {
  promptId = msg.id
  send({
    jsonrpc: '2.0',
    id: 99,
    method: 'session/request_permission',
    params: {
      toolCall: { name: 'mcp_corvus_read', title: 'corvus:read' },
      options: [
        { optionId: 'allow', kind: 'allow_once' },
        { optionId: 'deny', kind: 'reject_once' },
      ],
    },
  })
} else if (!msg.method) {
  trace.replies[msg.id] = msg.result ?? msg.error
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hidden' } } },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 1 ' } } },
  })
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 2' } } },
  })
  saveTrace()
  send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn', usage: { costUsd: 0.012 } } })
}
`,
    })

    const bytes = new Uint8Array([1, 2, 3, 4])
    const res = await acpComplete(
      {
        label: 'TestACP',
        bin: fakeBin,
        args: ['acp'],
        workDir: dir,
        inlineSystem: true,
        initMeta: { mode: 'complete' },
      },
      {
        system: 'Be exact.',
        text: 'Fix this.',
        images: [{ mediaType: 'image/png', data: bytes }],
      },
    )

    expect(res).toEqual({ text: 'Part 1 Part 2', model: 'm1', costUsd: 0.012 })

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      requests: { method: string; params: Record<string, unknown> }[]
      replies: Record<string, unknown>
    }
    expect(trace.requests.find((r) => r.method === 'session/new')?.params.mcpServers).toEqual([])
    expect(trace.requests.find((r) => r.method === 'session/prompt')?.params.prompt).toEqual([
      { type: 'image', mimeType: 'image/png', data: Buffer.from(bytes).toString('base64') },
      {
        type: 'text',
        text: 'System instructions (follow strictly):\nBe exact.\n\n---\n\nFix this.',
      },
    ])
    expect(trace.replies['99']).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
  })

  it('handles pre-abort, deterministic mid-turn abort, cancelled stopReason, spawn failure, and crash with stderr', async () => {
    const dir = await tempDir('corvus-acp-complete-err-')

    const preAborted = new AbortController()
    preAborted.abort()
    await expect(
      acpComplete(
        { label: 'TestACP', bin: 'unused', args: [], workDir: dir },
        { system: 'Sys', text: 'Hi', signal: preAborted.signal },
      ),
    ).rejects.toThrow('Cancelled')

    const syncThrowSpawn: typeof spawn = () => {
      throw new Error('ENOENT sync')
    }
    await expect(
      acpComplete(
        { label: 'TestACP', bin: '/bad/bin', args: [], workDir: dir, spawnFn: syncThrowSpawn },
        { system: 'Sys', text: 'Hi' },
      ),
    ).rejects.toThrow("Failed to start '/bad/bin': ENOENT sync")

    const readyFile = join(dir, 'prompt-started')
    const midAbortBin = await writeFakeJsonRpcCli(dir, 'fake-complete-abort', {
      handlerBody: `
if (msg.method === 'initialize') {
  send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
} else if (msg.method === 'session/new') {
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'c-abort' } })
} else if (msg.method === 'session/prompt') {
  writeFileSync(${JSON.stringify(readyFile)}, 'ready')
}
`,
    })
    const ac = new AbortController()
    const watcher = watch(dir, (_event, filename) => {
      if (filename === 'prompt-started') {
        ac.abort()
      }
    })
    try {
      await expect(
        acpComplete(
          {
            label: 'TestACP',
            bin: midAbortBin,
            args: [],
            workDir: dir,
            cancelMeta: { cancelTrigger: 'ctrl_c' },
          },
          { system: 'Sys', text: 'Hi', signal: ac.signal },
        ),
      ).rejects.toThrow('Cancelled')
    } finally {
      watcher.close()
    }

    const cancelledBin = await writeFakeJsonRpcCli(dir, 'fake-complete-cancelled', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: { sessionId: 'c-1' } },
        'session/prompt': { result: { stopReason: 'cancelled' } },
      },
    })
    await expect(
      acpComplete(
        { label: 'TestACP', bin: cancelledBin, args: [], workDir: dir },
        { system: 'Sys', text: 'Hi' },
      ),
    ).rejects.toThrow('Cancelled')

    const noIdBin = await writeFakeJsonRpcCli(dir, 'fake-complete-noid', {
      methods: {
        initialize: { result: { protocolVersion: 1, agentCapabilities: {} } },
        'session/new': { result: {} },
      },
    })
    await expect(
      acpComplete(
        { label: 'TestACP', bin: noIdBin, args: [], workDir: dir },
        { system: 'Sys', text: 'Hi' },
      ),
    ).rejects.toThrow(/^TestACP ACP session\/new returned no sessionId$/)

    const crashBin = await writeFakeNdjsonCli(dir, 'fake-complete-crash', {
      stderr: 'quota exhausted\n',
      exitCode: 1,
    })
    await expect(
      acpComplete(
        { label: 'TestACP', bin: crashBin, args: [], workDir: dir },
        { system: 'Sys', text: 'Hi' },
      ),
    ).rejects.toThrow(/TestACP failed:.*quota exhausted/)
  })
})
