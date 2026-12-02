import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGrokProvider, GROK_MODELS } from './grok.ts'
import type { ChatEvent, McpLaunch } from './types.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function writeFakeCli(dir: string, name: string, scriptBody: string): Promise<string> {
  const scriptPath = join(dir, name)
  await writeFile(scriptPath, `#!/usr/bin/env node\n${scriptBody}`, 'utf8')
  await chmod(scriptPath, 0o755)
  return scriptPath
}

async function collectEvents(iter: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = []
  for await (const event of iter) {
    events.push(event)
  }
  return events
}

const TEST_MCP: McpLaunch = {
  command: '/usr/bin/node',
  args: ['/abs/corvus/apps/server/src/cli.ts', 'mcp'],
  env: { CORVUS_DATA_DIR: '/abs/corvus/data' },
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('createGrokProvider', () => {
  it('detects installed, missing (ENOENT), and failing binaries', async () => {
    const dir = await makeTempDir('corvus-grok-detect-')
    const okBin = await writeFakeCli(
      dir,
      'grok-ok',
      `process.stdout.write('grok 1.0.92 (abc123) [stable]\\n')`,
    )
    const failBin = await writeFakeCli(
      dir,
      'grok-fail',
      `process.stderr.write('broken binary\\n'); process.exit(1)`,
    )

    const okProvider = createGrokProvider({ mcp: TEST_MCP, bin: okBin, workDir: dir })
    expect(okProvider.id).toBe('grok')
    expect(okProvider.label).toBe('Grok CLI')
    expect(await okProvider.detect()).toEqual({
      available: true,
      detail: 'grok 1.0.92 (abc123) [stable]',
    })

    const missingBin = join(dir, 'no-such-grok')
    const missingProvider = createGrokProvider({ mcp: TEST_MCP, bin: missingBin, workDir: dir })
    const missingDet = await missingProvider.detect()
    expect(missingDet.available).toBe(false)
    expect(missingDet.detail).toContain('not found in PATH')

    const failProvider = createGrokProvider({ mcp: TEST_MCP, bin: failBin, workDir: dir })
    const failDet = await failProvider.detect()
    expect(failDet.available).toBe(false)
    expect(failDet.detail).toContain('broken binary')
  })

  it('probes models dynamically via ACP initialize, skips probe when probe=false, and falls back on error', async () => {
    const dir = await makeTempDir('corvus-grok-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-grok-models',
      `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(${JSON.stringify(startsFile)}, 'start\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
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
                _meta: { reasoningEfforts: [{ value: 'xhigh' }, { value: 'low' }, { value: 'high' }] },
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
    }) + '\\n')
  }
})
`,
    )

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    // probe: false returns static fallback without spawning.
    const staticModels = await provider.listModels({ probe: false })
    expect(staticModels).toBe(GROK_MODELS)
    await expect(readFile(startsFile, 'utf8')).rejects.toThrow()

    // probe: true queries ACP initialize and caches.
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

    // Failing binary falls back cleanly.
    const broken = createGrokProvider({ mcp: TEST_MCP, bin: join(dir, 'missing'), workDir: dir })
    expect(await broken.listModels()).toBe(GROK_MODELS)
  })

  it('runs a full ACP turn with MCP wiring, tool permission gating, use_tool unwrapping, and streaming', async () => {
    const dir = await makeTempDir('corvus-grok-turn-')
    const workDir = join(dir, 'scratch')
    const logFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-grok',
      `
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const argv = process.argv.slice(2)
const profileIdx = argv.indexOf('--agent-profile')
const profileText = profileIdx !== -1 && argv[profileIdx + 1] ? readFileSync(argv[profileIdx + 1], 'utf8') : ''
const trace = { argv, profileText, cwd: process.cwd(), requests: [], permissionReplies: {} }
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

let promptReqId = null
let permStage = 0

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method) {
    trace.requests.push({ method: msg.method, params: msg.params })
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
      // Ask permission for a disallowed shell tool first, then an allowed corvus MCP tool, plus fs callback.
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

  // Response to our server-to-client requests (100, 101, 102)
  trace.permissionReplies[msg.id] = msg.result ?? msg.error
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
    writeFileSync(${JSON.stringify(logFile)}, JSON.stringify(trace))
    send({ jsonrpc: '2.0', id: promptReqId, result: { stopReason: 'end_turn' } })
  }
})
`,
    )

    const provider = createGrokProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    const events = await collectEvents(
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
      permissionReplies: Record<string, unknown>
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

    // Shell tool rejected, Corvus MCP tool allowed, fs callback rejected with -32601.
    expect(trace.permissionReplies['100']).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject-once' },
    })
    expect(trace.permissionReplies['101']).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow-once' },
    })
    expect(trace.permissionReplies['102']).toMatchObject({ code: -32601 })

    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'grok-sess-1' },
      { type: 'model', model: 'grok-4.6' },
      { type: 'tool_call', id: 'tc_mcp', name: 'search', input: { query: 'inode' } },
      { type: 'tool_result', id: 'tc_mcp', output: 'sysprog:fs.c#L1-10', isError: false },
      { type: 'text', text: 'Inodes are in sysprog:fs.c#L1-10.' },
    ])
    const last = events[events.length - 1]
    expect(last?.type).toBe('done')
    if (last?.type === 'done') {
      expect(last.status).toBe('completed')
    }
  })

  it('handles abort cancellation and non-zero process exit cleanly', async () => {
    const dir = await makeTempDir('corvus-grok-abort-')
    const cancelLog = join(dir, 'cancelled.txt')

    const hangingBin = await writeFakeCli(
      dir,
      'grok-hang',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-sess' } })
  } else if (msg.method === 'session/cancel') {
    writeFileSync(${JSON.stringify(cancelLog)}, JSON.stringify(msg.params))
  }
})
`,
    )

    const abortController = new AbortController()
    const provider = createGrokProvider({ mcp: TEST_MCP, bin: hangingBin, workDir: dir })
    setTimeout(() => abortController.abort(), 150)

    const abortedEvents = await collectEvents(
      provider.turn({
        prompt: 'Hang forever',
        system: 'System',
        history: [],
        signal: abortController.signal,
      }),
    )
    const doneEvents = abortedEvents.filter((e) => e.type === 'done')
    expect(doneEvents).toHaveLength(1)
    expect(doneEvents[0]).toMatchObject({ type: 'done', status: 'interrupted' })

    // Crash mid-turn emits exactly one failed done event with stderr tail.
    const crashBin = await writeFakeCli(
      dir,
      'grok-crash',
      `process.stderr.write('grok panic: auth expired\\n'); process.exit(2)`,
    )
    const crashProvider = createGrokProvider({ mcp: TEST_MCP, bin: crashBin, workDir: dir })
    const crashEvents = await collectEvents(
      crashProvider.turn({ prompt: 'Crash', system: 'System', history: [] }),
    )
    expect(crashEvents).toHaveLength(1)
    expect(crashEvents[0]).toMatchObject({ type: 'done', status: 'failed' })
    if (crashEvents[0]?.type === 'done') {
      expect(crashEvents[0].error).toContain('auth expired')
    }
  })

  it('runs complete() over ACP with image blocks, no MCP servers, profile cleanup, and text accumulation', async () => {
    const dir = await makeTempDir('corvus-grok-complete-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'complete-trace.json')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-grok-complete',
      `
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const argv = process.argv.slice(2)
const profileIdx = argv.indexOf('--agent-profile')
const profileText = profileIdx !== -1 && argv[profileIdx + 1] ? readFileSync(argv[profileIdx + 1], 'utf8') : ''
const trace = { argv, profileText, cwd: process.cwd(), requests: [] }
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (!msg.method) return
  trace.requests.push({ method: msg.method, params: msg.params })
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {},
        _meta: { modelState: { currentModelId: 'grok-4.7', availableModels: [] } },
      },
    })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'grok-comp-1',
        models: { currentModelId: 'grok-4.7', availableModels: [] },
      },
    })
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'grok-comp-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '<page>\\nClean ' } },
      },
    })
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'grok-comp-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'table.\\n</page>' } },
      },
    })
    writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(trace))
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', costUsd: 0.004 } })
  }
})
`,
    )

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
    const dir = await makeTempDir('corvus-grok-complete-err-')
    const workDir = join(dir, 'scratch')

    const crashBin = await writeFakeCli(
      dir,
      'grok-complete-crash',
      `process.stderr.write('Insufficient credits on account\\n'); process.exit(1)`,
    )
    const crashProvider = createGrokProvider({ mcp: TEST_MCP, bin: crashBin, workDir })
    await expect(crashProvider.complete?.({ system: 'Sys', text: 'Page' })).rejects.toThrow(
      /Grok CLI failed:.*Insufficient credits on account/,
    )
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )

    const hangBin = await writeFakeCli(
      dir,
      'grok-complete-hang',
      `
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-c1' } })
  }
})
`,
    )
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 120)
    const hangProvider = createGrokProvider({ mcp: TEST_MCP, bin: hangBin, workDir })
    await expect(
      hangProvider.complete?.({ system: 'Sys', text: 'Page', signal: ac.signal }),
    ).rejects.toThrow('Cancelled')
    expect((await readdir(workDir)).filter((f) => f.startsWith('.corvus-grok-profile-'))).toEqual(
      [],
    )
  })
})
