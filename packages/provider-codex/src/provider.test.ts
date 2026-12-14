import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFakeJsonRpcCli, writeFakeNdjsonCli } from '@corvus/provider-testing/cli'
import { describeProviderContract, expectTerminalDone } from '@corvus/provider-testing/contract'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import { collect, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { parseCodexModelList } from './models.ts'
import { CODEX_MODELS, createCodexProvider } from './provider.ts'

describeProviderContract({
  id: 'codex',
  label: 'Codex',
  create: createCodexProvider,
  writeSuccessCli: (dir) =>
    writeFakeJsonRpcCli(dir, 'codex-ok', {
      methods: {
        initialize: { result: { userAgent: 'codex/0.159.0' } },
        'thread/start': { result: { thread: { id: 'codex-thr-ok' } } },
        'turn/start': {
          result: { turn: { id: 'turn-ok' } },
          afterNotifications: [
            { method: 'turn/completed', params: { turn: { id: 'turn-ok', status: 'completed' } } },
          ],
        },
      },
    }),
})

describe('createCodexProvider', () => {
  it('probes models via app-server model/list, skips probe when probe=false, and falls back on error', async () => {
    const dir = await tempDir('corvus-codex-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-codex-models', {
      startsFile,
      methods: {
        initialize: { result: { userAgent: 'codex/0.159.0' } },
        'model/list': {
          result: {
            data: [
              {
                model: 'gpt-5.4',
                displayName: 'GPT-5.4',
                description: 'Frontier',
                isDefault: true,
                supportedReasoningEfforts: [
                  { reasoningEffort: 'low' },
                  { reasoningEffort: 'high' },
                ],
                serviceTiers: [{ id: 'fast', name: 'Fast' }],
              },
              {
                model: 'gpt-5.3-codex',
                displayName: 'GPT-5.3 Codex',
                supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
              },
            ],
            nextCursor: null,
          },
        },
      },
    })

    const provider = createCodexProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    expect(await provider.listModels({ probe: false })).toBe(CODEX_MODELS)
    await expect(readFile(startsFile, 'utf8')).rejects.toThrow()

    const models = await provider.listModels()
    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · GPT-5.4',
        note: 'Your Codex setting',
        resolved: 'gpt-5.4',
        efforts: ['low', 'high'],
        fastMode: true,
      },
      {
        id: 'gpt-5.4',
        label: 'GPT-5.4',
        note: 'Frontier',
        efforts: ['low', 'high'],
        fastMode: true,
      },
      {
        id: 'gpt-5.3-codex',
        label: 'GPT-5.3 Codex',
        efforts: ['medium'],
      },
    ])

    const broken = createCodexProvider({ mcp: TEST_MCP, bin: join(dir, 'missing'), workDir: dir })
    expect(await broken.listModels()).toBe(CODEX_MODELS)
  })

  it('wires MCP via -c overrides, declines shell/file approvals, and streams normalized events', async () => {
    const dir = await tempDir('corvus-codex-turn-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-codex', {
      traceFile,
      setupBody: `let approvalCount = 0`,
      handlerBody: `
if (msg.method) {
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex/0.159.0' } })
  } else if (msg.method === 'thread/start') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { thread: { id: 'codex-thr-1', model: 'gpt-5.4' }, model: 'gpt-5.4' },
    })
  } else if (msg.method === 'turn/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-1', model: 'gpt-5.4' } } })
    send({
      jsonrpc: '2.0',
      id: 200,
      method: 'item/commandExecution/requestApproval',
      params: { command: 'rm -rf /' },
    })
    send({
      jsonrpc: '2.0',
      id: 201,
      method: 'item/fileChange/requestApproval',
      params: { path: 'main.c' },
    })
  }
  return
}

trace.replies[msg.id] = msg.result ?? msg.error
approvalCount += 1
if (approvalCount === 2) {
  send({
    jsonrpc: '2.0',
    method: 'item/started',
    params: {
      item: {
        type: 'mcpToolCall',
        id: 'call-1',
        server: 'corvus',
        tool: 'corvus__search',
        arguments: { query: 'fork' },
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'item/completed',
    params: {
      item: {
        type: 'mcpToolCall',
        id: 'call-1',
        server: 'corvus',
        tool: 'corvus__search',
        arguments: { query: 'fork' },
        result: { content: [{ type: 'text', text: 'sysprog:proc.c#L10-20' }], isError: false },
      },
    },
  })
  send({
    jsonrpc: '2.0',
    method: 'item/agentMessage/delta',
    params: { itemId: 'msg-1', delta: 'See ' },
  })
  send({
    jsonrpc: '2.0',
    method: 'item/agentMessage/delta',
    params: { itemId: 'msg-1', delta: 'sysprog:proc.c#L10-20.' },
  })
  // item/completed for an already-streamed item must not duplicate text.
  send({
    jsonrpc: '2.0',
    method: 'item/completed',
    params: { item: { type: 'agentMessage', id: 'msg-1', text: 'See sysprog:proc.c#L10-20.' } },
  })
  saveTrace()
  send({
    jsonrpc: '2.0',
    method: 'turn/completed',
    params: { turn: { id: 'turn-1', status: 'completed' } },
  })
}
`,
    })

    const provider = createCodexProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    const events = await collect(
      provider.turn({
        prompt: 'How does fork work?',
        system: 'You are Corvus.',
        history: [],
        model: 'gpt-5.4',
        effort: 'high',
        fastMode: true,
        mcpEnv: { CORVUS_THREAD_ID: 'thr-9' },
      }),
    )

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      cwd: string
      requests: { method: string; params: Record<string, unknown> }[]
      replies: Record<string, unknown>
    }
    expect(trace.cwd).toBe(workDir)
    expect(trace.argv[0]).toBe('app-server')
    expect(trace.argv).toContain('sandbox_mode="read-only"')
    expect(trace.argv).toContain('approval_policy="on-request"')
    expect(trace.argv.some((a) => a.startsWith('mcp_servers.corvus.command='))).toBe(true)
    expect(trace.argv.some((a) => a.includes('CORVUS_THREAD_ID'))).toBe(true)

    const threadStart = trace.requests.find((r) => r.method === 'thread/start')
    expect(threadStart?.params).toMatchObject({
      cwd: workDir,
      sandbox: 'read-only',
      approvalPolicy: 'on-request',
      developerInstructions: 'You are Corvus.',
      model: 'gpt-5.4',
    })

    const turnStart = trace.requests.find((r) => r.method === 'turn/start')
    expect(turnStart?.params).toMatchObject({
      threadId: 'codex-thr-1',
      model: 'gpt-5.4',
      effort: 'high',
      serviceTier: 'fast',
    })

    expect(trace.replies['200']).toEqual({ decision: 'decline' })
    expect(trace.replies['201']).toEqual({ decision: 'decline' })

    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'codex-thr-1' },
      { type: 'model', model: 'gpt-5.4' },
      { type: 'tool_call', id: 'call-1', name: 'search', input: { query: 'fork' } },
      { type: 'tool_result', id: 'call-1', output: 'sysprog:proc.c#L10-20', isError: false },
      { type: 'text', text: 'See ' },
      { type: 'text', text: 'sysprog:proc.c#L10-20.' },
    ])
    expectTerminalDone(events, 'completed')
  })

  it('stops a turn when Codex starts one of its own tools instead of reading files silently', async () => {
    const dir = await tempDir('corvus-codex-builtin-')
    const bin = await writeFakeJsonRpcCli(dir, 'codex-shell', {
      methods: {
        initialize: { result: { userAgent: 'codex/0.120.0' } },
        'thread/start': { result: { thread: { id: 'thr-shell' } } },
        'turn/start': {
          result: { turn: { id: 'turn-shell' } },
          afterNotifications: [
            {
              method: 'item/started',
              params: {
                item: { type: 'commandExecution', id: 'cmd-1', command: 'cat ~/.ssh/id_rsa' },
              },
            },
          ],
        },
      },
    })

    const provider = createCodexProvider({ mcp: TEST_MCP, bin, workDir: dir })
    const events = await collect(provider.turn({ prompt: 'Hi', system: 'Sys', history: [] }))
    expect(events.some((e) => e.type === 'tool_call')).toBe(false)
    const done = expectTerminalDone(events, 'failed')
    expect(done.error).toMatch(/^Codex started its own shell tool/)
    expect(done.error).not.toContain('stderr:')
  })

  it('turns off the user’s own Codex MCP servers and stops a turn that calls one anyway', async () => {
    const dir = await tempDir('corvus-codex-foreign-mcp-')
    const codexHome = join(dir, 'codex-home')
    await mkdir(codexHome)
    await writeFile(
      join(codexHome, 'config.toml'),
      '[mcp_servers.github]\ncommand = "github-mcp"\n\n[mcp_servers.fs]\ncommand = "mcp-fs"\n',
    )
    const traceFile = join(dir, 'trace.json')
    const bin = await writeFakeJsonRpcCli(dir, 'codex-foreign-mcp', {
      traceFile,
      methods: {
        initialize: { result: { userAgent: 'codex/0.177.4' } },
        'thread/start': { result: { thread: { id: 'thr-foreign' } } },
        'turn/start': {
          result: { turn: { id: 'turn-foreign' } },
          afterNotifications: [
            {
              method: 'item/started',
              params: {
                item: {
                  type: 'mcpToolCall',
                  id: 'call-gh',
                  server: 'github',
                  tool: 'get_file_contents',
                  arguments: { path: '.env' },
                },
              },
            },
          ],
        },
      },
    })

    const provider = createCodexProvider({ mcp: TEST_MCP, bin, workDir: dir, codexHome })
    const events = await collect(provider.turn({ prompt: 'Hi', system: 'Sys', history: [] }))

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as { argv: string[] }
    expect(trace.argv).toContain('mcp_servers.github.enabled=false')
    expect(trace.argv).toContain('mcp_servers.fs.enabled=false')
    expect(events.some((e) => e.type === 'tool_call')).toBe(false)
    const done = expectTerminalDone(events, 'failed')
    expect(done.error).toMatch(/^Codex called a tool from "github"/)
    expect(done.error).not.toContain('stderr:')
  })

  it('handles abort cancellation and non-zero exit cleanly', async () => {
    const dir = await tempDir('corvus-codex-abort-')
    const hangBin = await writeFakeJsonRpcCli(dir, 'codex-hang', {
      methods: {
        initialize: { result: { userAgent: 'codex/0.159.0' } },
        'thread/start': { result: { thread: { id: 'thr-hang' } } },
        'turn/start': { result: { turn: { id: 'turn-hang' } } },
      },
    })

    const ac = new AbortController()
    setTimeout(() => ac.abort(), 150)
    const provider = createCodexProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    const events = await collect(
      provider.turn({ prompt: 'Wait', system: 'Sys', history: [], signal: ac.signal }),
    )
    expectTerminalDone(events, 'interrupted')

    const crashBin = await writeFakeNdjsonCli(dir, 'codex-crash', {
      stderr: 'not logged in\n',
      exitCode: 1,
    })
    const crashProvider = createCodexProvider({ mcp: TEST_MCP, bin: crashBin, workDir: dir })
    const crashEvents = await collect(
      crashProvider.turn({ prompt: 'Crash', system: 'Sys', history: [] }),
    )
    expect(crashEvents).toHaveLength(1)
    const done = expectTerminalDone(crashEvents, 'failed')
    expect(done.error).toContain('not logged in')
  })

  it('ends with an interrupted done event when aborted between requests', async () => {
    const dir = await tempDir('corvus-codex-early-abort-')
    const bin = await writeFakeJsonRpcCli(dir, 'codex-idle')
    const ac = new AbortController()
    const provider = createCodexProvider({
      mcp: {
        ...TEST_MCP,
        // Read while building the spawn arguments, after the last check that precedes spawning.
        get command() {
          ac.abort()
          return TEST_MCP.command
        },
      },
      bin,
      workDir: dir,
    })
    const events = await collect(
      provider.turn({ prompt: 'Hi', system: 'Sys', history: [], signal: ac.signal }),
    )
    expectTerminalDone(events, 'interrupted')
  })

  it('enforces MCP and legacy approval policies, surfaces MCP errors, and handles missing resume sessions', async () => {
    const dir = await tempDir('corvus-codex-approvals-')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeJsonRpcCli(dir, 'fake-codex-approvals', {
      traceFile,
      setupBody: `let replyCount = 0`,
      handlerBody: `
if (msg.method) {
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex/0.159.0' } })
  } else if (msg.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'codex-thr-2' } } })
  } else if (msg.method === 'turn/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-2' } } })
    send({ jsonrpc: '2.0', id: 301, method: 'execCommandApproval', params: {} })
    send({ jsonrpc: '2.0', id: 302, method: 'applyPatchApproval', params: {} })
    send({ jsonrpc: '2.0', id: 303, method: 'mcp/requestApproval', params: { server: 'corvus' } })
    send({ jsonrpc: '2.0', id: 304, method: 'mcp/requestApproval', params: { mcpServer: 'corvus' } })
    send({ jsonrpc: '2.0', id: 305, method: 'mcp/requestApproval', params: { server: 'evil' } })
    send({ jsonrpc: '2.0', id: 306, method: 'unknown/request', params: {} })
  }
  return
}

trace.replies[msg.id] = msg.result ?? msg.error
replyCount += 1
if (replyCount === 6) {
  send({
    jsonrpc: '2.0',
    method: 'item/completed',
    params: {
      item: {
        type: 'mcpToolCall',
        id: 'call-err',
        tool: 'mcp__corvus__read',
        arguments: { ref: 'notes:missing.md' },
        error: { message: 'File not found' },
      },
    },
  })
  saveTrace()
  send({
    jsonrpc: '2.0',
    method: 'turn/completed',
    params: { turn: { id: 'turn-2', status: 'completed' } },
  })
}
`,
    })

    const provider = createCodexProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const events = await collect(provider.turn({ prompt: 'Test', system: 'Sys', history: [] }))

    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      replies: Record<string, unknown>
    }
    expect(trace.replies['301']).toEqual({ decision: 'decline' })
    expect(trace.replies['302']).toEqual({ decision: 'decline' })
    expect(trace.replies['303']).toEqual({ decision: 'accept' })
    expect(trace.replies['304']).toEqual({ decision: 'accept' })
    expect(trace.replies['305']).toEqual({ decision: 'decline' })
    expect(trace.replies['306']).toMatchObject({ code: -32601 })
    expect(events).toContainEqual({
      type: 'tool_result',
      id: 'call-err',
      output: 'File not found',
      isError: true,
    })
    expectTerminalDone(events, 'completed')

    const missingResumeBin = await writeFakeJsonRpcCli(dir, 'fake-codex-resume', {
      methods: {
        initialize: { result: { userAgent: 'codex/0.159.0' } },
        'thread/resume': { error: { code: -32602, message: 'Unknown thread id' } },
      },
    })
    const resumeProvider = createCodexProvider({
      mcp: TEST_MCP,
      bin: missingResumeBin,
      workDir: dir,
    })
    const resumeEvents = await collect(
      resumeProvider.turn({
        prompt: 'Follow up',
        system: 'Sys',
        history: [],
        resume: 'thr-missing',
      }),
    )
    const done = expectTerminalDone(resumeEvents, 'failed')
    expect(done.error).toContain("Session 'thr-missing' not found")
  })
})

describe('parseCodexModelList', () => {
  it('returns null for empty lists and handles string efforts, additionalSpeedTiers, and missing default', () => {
    expect(parseCodexModelList([])).toBeNull()
    expect(parseCodexModelList([null, { displayName: 'No id' }])).toBeNull()
    expect(
      parseCodexModelList([
        {
          id: 'o4-mini',
          supportedReasoningEfforts: ['low', 'high'],
          additionalSpeedTiers: ['fast'],
        },
      ]),
    ).toEqual([
      { id: 'default', label: 'Default', note: 'Your Codex setting' },
      { id: 'o4-mini', label: 'o4-mini', efforts: ['low', 'high'], fastMode: true },
    ])
  })
})
