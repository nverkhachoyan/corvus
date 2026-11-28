import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CODEX_MODELS, createCodexProvider } from './codex.ts'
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

describe('createCodexProvider', () => {
  it('detects installed, missing (ENOENT), and failing binaries', async () => {
    const dir = await makeTempDir('corvus-codex-detect-')
    const okBin = await writeFakeCli(
      dir,
      'codex-ok',
      `process.stdout.write('codex-cli 0.159.0\\n')`,
    )
    const failBin = await writeFakeCli(
      dir,
      'codex-fail',
      `process.stderr.write('corrupt binary\\n'); process.exit(1)`,
    )

    const okProvider = createCodexProvider({ mcp: TEST_MCP, bin: okBin, workDir: dir })
    expect(okProvider.id).toBe('codex')
    expect(okProvider.label).toBe('Codex')
    expect(await okProvider.detect()).toEqual({ available: true, detail: 'codex-cli 0.159.0' })

    const missing = createCodexProvider({
      mcp: TEST_MCP,
      bin: join(dir, 'no-codex'),
      workDir: dir,
    })
    const missingDet = await missing.detect()
    expect(missingDet.available).toBe(false)
    expect(missingDet.detail).toContain('not found in PATH')

    const failing = createCodexProvider({ mcp: TEST_MCP, bin: failBin, workDir: dir })
    const failDet = await failing.detect()
    expect(failDet.available).toBe(false)
    expect(failDet.detail).toContain('corrupt binary')
  })

  it('probes models via app-server model/list, skips probe when probe=false, and falls back on error', async () => {
    const dir = await makeTempDir('corvus-codex-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-codex-models',
      `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(${JSON.stringify(startsFile)}, 'start\\n')
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex/0.159.0' } })
  } else if (msg.method === 'model/list') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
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
    })
  }
})
`,
    )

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
    const dir = await makeTempDir('corvus-codex-turn-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'trace.json')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-codex',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const trace = { argv: process.argv.slice(2), cwd: process.cwd(), requests: [], approvalReplies: {} }
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

let approvalCount = 0

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method) {
    trace.requests.push({ method: msg.method, params: msg.params })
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

  trace.approvalReplies[msg.id] = msg.result ?? msg.error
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
    writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(trace))
    send({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: { turn: { id: 'turn-1', status: 'completed' } },
    })
  }
})
`,
    )

    const provider = createCodexProvider({ mcp: TEST_MCP, bin: fakeBin, workDir })
    const events = await collectEvents(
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
      approvalReplies: Record<string, unknown>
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

    expect(trace.approvalReplies['200']).toEqual({ decision: 'decline' })
    expect(trace.approvalReplies['201']).toEqual({ decision: 'decline' })

    expect(events.slice(0, -1)).toEqual([
      { type: 'session', sessionId: 'codex-thr-1' },
      { type: 'model', model: 'gpt-5.4' },
      { type: 'tool_call', id: 'call-1', name: 'search', input: { query: 'fork' } },
      { type: 'tool_result', id: 'call-1', output: 'sysprog:proc.c#L10-20', isError: false },
      { type: 'text', text: 'See ' },
      { type: 'text', text: 'sysprog:proc.c#L10-20.' },
    ])
    expect(events[events.length - 1]).toMatchObject({ type: 'done', status: 'completed' })
  })

  it('handles abort cancellation and non-zero exit cleanly', async () => {
    const dir = await makeTempDir('corvus-codex-abort-')
    const hangBin = await writeFakeCli(
      dir,
      'codex-hang',
      `
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex/0.159.0' } })
  } else if (msg.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr-hang' } } })
  } else if (msg.method === 'turn/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-hang' } } })
  }
})
`,
    )

    const ac = new AbortController()
    setTimeout(() => ac.abort(), 150)
    const provider = createCodexProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    const events = await collectEvents(
      provider.turn({ prompt: 'Wait', system: 'Sys', history: [], signal: ac.signal }),
    )
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1)
    expect(events[events.length - 1]).toMatchObject({ type: 'done', status: 'interrupted' })

    const crashBin = await writeFakeCli(
      dir,
      'codex-crash',
      `process.stderr.write('not logged in\\n'); process.exit(1)`,
    )
    const crashProvider = createCodexProvider({ mcp: TEST_MCP, bin: crashBin, workDir: dir })
    const crashEvents = await collectEvents(
      crashProvider.turn({ prompt: 'Crash', system: 'Sys', history: [] }),
    )
    expect(crashEvents).toHaveLength(1)
    expect(crashEvents[0]).toMatchObject({ type: 'done', status: 'failed' })
    if (crashEvents[0]?.type === 'done') {
      expect(crashEvents[0].error).toContain('not logged in')
    }
  })
})
