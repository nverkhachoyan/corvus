import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { McpLaunch } from '@corvus/provider-core/types'
import { collect, tempDir, writeFakeCli } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createAcpUpdateNormalizer, isCorvusAcpToolCall } from './acp.ts'
import { createGeminiProvider, GEMINI_MODELS } from './gemini.ts'

const TEST_MCP: McpLaunch = {
  command: '/usr/bin/node',
  args: ['/abs/corvus/apps/server/src/cli.ts', 'mcp'],
  env: { CORVUS_DATA_DIR: '/abs/corvus/data' },
}

describe('createGeminiProvider', () => {
  it('detects installed, missing (ENOENT), and failing binaries', async () => {
    const dir = await tempDir('corvus-gemini-detect-')
    const okBin = await writeFakeCli(dir, 'gemini-ok', `process.stdout.write('0.25.0\\n')`)
    const failBin = await writeFakeCli(
      dir,
      'gemini-fail',
      `process.stderr.write('bad install\\n'); process.exit(1)`,
    )

    const okProvider = createGeminiProvider({ mcp: TEST_MCP, bin: okBin, workDir: dir })
    expect(okProvider.id).toBe('gemini')
    expect(okProvider.label).toBe('Antigravity')
    expect(await okProvider.detect()).toEqual({ available: true, detail: '0.25.0' })

    const missing = createGeminiProvider({
      mcp: TEST_MCP,
      bin: join(dir, 'no-gemini'),
      workDir: dir,
    })
    const missingDet = await missing.detect()
    expect(missingDet.available).toBe(false)
    expect(missingDet.detail).toContain('not found in PATH')

    const failing = createGeminiProvider({ mcp: TEST_MCP, bin: failBin, workDir: dir })
    const failDet = await failing.detect()
    expect(failDet.available).toBe(false)
    expect(failDet.detail).toContain('bad install')
  })

  it('probes models via ACP session/new, skips probe when probe=false, and falls back on error', async () => {
    const dir = await tempDir('corvus-gemini-models-')
    const startsFile = join(dir, 'starts.log')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-gemini-models',
      `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(${JSON.stringify(startsFile)}, 'start\\n')
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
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
    })
  }
})
`,
    )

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

    const fakeBin = await writeFakeCli(
      dir,
      'fake-gemini',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const trace = { argv: process.argv.slice(2), cwd: process.cwd(), requests: [], replies: {} }
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

let promptId = null
let replyCount = 0

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method) {
    trace.requests.push({ method: msg.method, params: msg.params })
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
      // Simulate history replay arriving during session/load (must be ignored by adapter).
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
        writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(trace))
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
    writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(trace))
    send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })
  }
})
`,
    )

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
    expect(events[events.length - 1]).toMatchObject({ type: 'done', status: 'completed' })

    // Verify resume suppresses replayed history chunks.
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
    const hangBin = await writeFakeCli(
      dir,
      'gemini-hang',
      `
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'hang-1' } })
  }
})
`,
    )

    const ac = new AbortController()
    setTimeout(() => ac.abort(), 150)
    const provider = createGeminiProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    const events = await collect(
      provider.turn({ prompt: 'Wait', system: 'Sys', history: [], signal: ac.signal }),
    )
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1)
    expect(events[events.length - 1]).toMatchObject({ type: 'done', status: 'interrupted' })

    const failBin = await writeFakeCli(
      dir,
      'gemini-fail',
      `process.stderr.write('gemini auth required\\n'); process.exit(1)`,
    )
    const failProvider = createGeminiProvider({ mcp: TEST_MCP, bin: failBin, workDir: dir })
    const failEvents = await collect(
      failProvider.turn({ prompt: 'Hi', system: 'Sys', history: [] }),
    )
    expect(failEvents).toHaveLength(1)
    expect(failEvents[0]).toMatchObject({ type: 'done', status: 'failed' })
    if (failEvents[0]?.type === 'done') {
      expect(failEvents[0].error).toContain('gemini auth required')
    }
  })

  it('runs complete() over ACP with image blocks, no MCP servers, streamed text accumulation, and tool rejection', async () => {
    const dir = await tempDir('corvus-gemini-complete-')
    const workDir = join(dir, 'scratch')
    const traceFile = join(dir, 'complete-trace.json')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-gemini-complete',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const trace = { argv: process.argv.slice(2), cwd: process.cwd(), requests: [], permReply: null }
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

let promptId = null

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method) {
    trace.requests.push({ method: msg.method, params: msg.params })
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
  writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(trace))
  send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })
})
`,
    )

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

    const quotaBin = await writeFakeCli(
      dir,
      'gemini-quota',
      `
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'q-1' } })
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: 429, message: 'Resource exhausted: quota exceeded (429)' },
    })
  }
})
`,
    )
    const quotaProvider = createGeminiProvider({ mcp: TEST_MCP, bin: quotaBin, workDir: dir })
    await expect(quotaProvider.complete?.({ system: 'Sys', text: 'Page' })).rejects.toThrow(
      /Antigravity failed:.*quota exceeded \(429\)/,
    )

    const hangBin = await writeFakeCli(
      dir,
      'gemini-complete-hang',
      `
import { createInterface } from 'node:readline'
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'h-1' } })
  }
})
`,
    )
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 120)
    const hangProvider = createGeminiProvider({ mcp: TEST_MCP, bin: hangBin, workDir: dir })
    await expect(
      hangProvider.complete?.({ system: 'Sys', text: 'Page', signal: ac.signal }),
    ).rejects.toThrow('Cancelled')
  })

  it('probes models and efforts from ACP configOptions and applies model/effort on turn', async () => {
    const dir = await tempDir('corvus-antigravity-config-')
    const traceFile = join(dir, 'config-trace.json')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-agy-config',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const requests = []
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  requests.push({ method: msg.method, params: msg.params })
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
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
    })
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } })
  } else if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } })
  } else if (msg.method === 'session/prompt') {
    writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(requests))
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-cfg-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } },
      },
    })
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
  }
})
`,
    )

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
    expect(events[events.length - 1]).toMatchObject({ type: 'done', status: 'completed' })

    const requests = JSON.parse(await readFile(traceFile, 'utf8')) as {
      method: string
      params: Record<string, unknown>
    }[]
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

    const fakeBin = await writeFakeCli(
      dir,
      'fake-agy-efforts',
      `
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const requests = []
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
const rl = createInterface({ input: process.stdin })

rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  requests.push({ method: msg.method, params: msg.params })
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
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
    })
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
  } else if (msg.method === 'session/prompt') {
    writeFileSync(${JSON.stringify(traceFile)}, JSON.stringify(requests))
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy-eff-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Ok.' } },
      },
    })
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
  }
})
`,
    )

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

    // Explicit model + effort resolves to exact variant ID and reports canonical ID.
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
    const requests = JSON.parse(await readFile(traceFile, 'utf8')) as {
      method: string
      params: Record<string, unknown>
    }[]
    expect(requests).toContainEqual({
      method: 'session/set_model',
      params: { sessionId: 'agy-eff-1', modelId: 'h-xhigh' },
    })
    expect(requests.some((r) => r.method === 'session/set_config_option')).toBe(false)

    // Default model + explicit effort resolves against currentModelId's group.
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
    const defaultReqs = JSON.parse(await readFile(traceFile, 'utf8')) as {
      method: string
      params: Record<string, unknown>
    }[]
    expect(defaultReqs).toContainEqual({
      method: 'session/set_model',
      params: { sessionId: 'agy-eff-1', modelId: 'neon-low' },
    })
  })

  it('approves and normalizes Antigravity MCP tool calls identified by name without _meta', () => {
    // Matches the real `agy acp` 1.5.25 payload: `name` has the `mcp_corvus_` prefix,
    // `title` is prefixed with `Run `, and `_meta` is omitted.
    const antigravityMcpCall = {
      sessionUpdate: 'tool_call',
      toolCallId: 'call_10023789135128874034',
      name: 'mcp_corvus_recent_changes',
      args: { limit: 20, toolSummary: 'Recent git commits' },
      status: 'pending',
      kind: 'other',
      title: 'Run mcp_corvus_recent_changes',
      rawInput: { limit: 20, toolSummary: 'Recent git commits' },
    }
    expect(isCorvusAcpToolCall(antigravityMcpCall, 'corvus')).toBe(true)
    expect(isCorvusAcpToolCall(antigravityMcpCall, 'other')).toBe(false)

    // Built-in tools with a non-Corvus `name` must be denied even if `title` looks Corvus-prefixed.
    expect(
      isCorvusAcpToolCall(
        {
          toolCallId: 'call_shell',
          name: 'run_command',
          kind: 'execute',
          title: 'corvus: echo hi',
        },
        'corvus',
      ),
    ).toBe(false)

    const normalizer = createAcpUpdateNormalizer()
    const startEvents = normalizer.handleNotification('session/update', {
      sessionId: 'sess-1',
      update: { ...antigravityMcpCall, status: 'in_progress' },
    })
    expect(startEvents).toEqual([
      {
        type: 'tool_call',
        id: 'call_10023789135128874034',
        name: 'recent_changes',
        input: { limit: 20, toolSummary: 'Recent git commits' },
      },
    ])

    const doneEvents = normalizer.handleNotification('session/update', {
      sessionId: 'sess-1',
      update: {
        ...antigravityMcpCall,
        status: 'completed',
        rawOutput: '37a799f tokenizer: add control operators',
        content: [
          {
            type: 'content',
            content: { type: 'text', text: '37a799f tokenizer: add control operators' },
          },
        ],
      },
    })
    expect(doneEvents).toEqual([
      {
        type: 'tool_result',
        id: 'call_10023789135128874034',
        output: '37a799f tokenizer: add control operators',
        isError: false,
      },
    ])
  })
})
