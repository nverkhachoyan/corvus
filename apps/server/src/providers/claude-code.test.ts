import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import { writeFakeNdjsonCli } from '@corvus/provider-testing/cli'
import { describeProviderContract, expectTerminalDone } from '@corvus/provider-testing/contract'
import { createFakeProvider, TEST_MCP } from '@corvus/provider-testing/fake'
import { isProcessAlive, readArgv, readPrompt, waitForFile } from '@corvus/provider-testing/process'
import type { ChatEvent } from '@corvus/shared/chat'
import { collect, tempDir, writeFakeCli } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createClaudeCodeProvider, createStreamState, parseNdjsonLine } from './claude-code.ts'
import { defaultMcpLaunch, listProviders } from './registry.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const OK_RESULT = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 10,
  result: 'ok',
}

describeProviderContract({
  id: 'claude-code',
  label: 'Claude Code',
  create: createClaudeCodeProvider,
  writeSuccessCli: (dir) => writeFakeNdjsonCli(dir, 'fake-claude-ok', { lines: [OK_RESULT] }),
})

describe('createClaudeCodeProvider', () => {
  it('passes required flags, avoids forbidden flags, strips mcp prefix, handles chunked NDJSON, and completes', async () => {
    const dir = await tempDir('corvus-claude-ok-')
    const workDir = join(dir, 'nested', 'scratch')
    const argvFile = join(dir, 'argv.json')
    const cwdFile = join(dir, 'cwd.txt')

    const fakeBin = await writeFakeCli(
      dir,
      'fake-claude',
      `
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  process.stdout.write('2.1.332 (Claude Code)\\n')
  process.exit(0)
}

writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(args))
writeFileSync(${JSON.stringify(argvFile)} + '.stdin', readFileSync(0, 'utf8'))
writeFileSync(${JSON.stringify(cwdFile)}, process.cwd())

const sessionFlagIdx = args.indexOf('--session-id')
const sessionId = sessionFlagIdx !== -1 ? args[sessionFlagIdx + 1] : 'unknown'

const writeLine = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')

writeLine({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  model: 'claude-opus-5-5',
  mcp_servers: [{ name: 'corvus', status: 'connected' }],
})
process.stdout.write('\\n')
process.stdout.write('not valid json debug noise\\n')
writeLine({
  type: 'system',
  subtype: 'thinking_tokens',
  tokens: 42,
})
writeLine({
  type: 'assistant',
  session_id: sessionId,
  message: {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'Search the notes first.' },
      { type: 'text', text: 'Let me search your notes.' },
      {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'mcp__corvus__search',
        input: { query: 'page tables' },
      },
    ],
  },
})
writeLine({
  type: 'user',
  session_id: sessionId,
  message: {
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: 'toolu_1',
        content: [
          { type: 'text', text: 'notes:vm.md#L1-5' },
          { type: 'text', text: 'Page tables map virtual to physical.' },
        ],
        is_error: false,
      },
    ],
  },
})
writeLine({
  type: 'rate_limit_event',
  status: 'allowed',
})

const splitLine = JSON.stringify({
  type: 'assistant',
  session_id: sessionId,
  message: {
    role: 'assistant',
    content: [{ type: 'text', text: 'Found it in notes:vm.md#L1-5.' }],
  },
}) + '\\n'
const mid = Math.floor(splitLine.length / 2)
process.stdout.write(splitLine.slice(0, mid))

setTimeout(() => {
  process.stdout.write(splitLine.slice(mid))
  writeLine({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 321,
    result: 'Found it in notes:vm.md#L1-5.',
    session_id: sessionId,
  })
  process.exit(0)
}, 30)
`,
    )

    const provider = createClaudeCodeProvider({
      mcp: TEST_MCP,
      bin: fakeBin,
      workDir,
    })

    expect(provider.id).toBe('claude-code')
    expect(provider.label).toBe('Claude Code')
    expect(await provider.detect()).toEqual({
      available: true,
      detail: '2.1.332 (Claude Code)',
    })

    const events = await collect(
      provider.turn({
        prompt: 'Explain page tables',
        system: 'You are Corvus.',
        history: [],
        model: 'sonnet',
      }),
    )

    const recordedArgv = await readArgv(argvFile)
    const recordedCwd = await readFile(cwdFile, 'utf8')
    expect(recordedCwd).toBe(workDir)

    expect(recordedArgv[0]).toBe('-p')
    expect(recordedArgv).not.toContain('Explain page tables')
    expect(await readPrompt(argvFile)).toBe('Explain page tables')
    expect(recordedArgv[recordedArgv.indexOf('--output-format') + 1]).toBe('stream-json')
    expect(recordedArgv).toContain('--verbose')
    expect(recordedArgv).toContain('--include-partial-messages')
    expect(recordedArgv[recordedArgv.indexOf('--thinking-display') + 1]).toBe('summarized')
    expect(recordedArgv).toContain('--strict-mcp-config')
    expect(recordedArgv[recordedArgv.indexOf('--tools') + 1]).toBe('')
    expect(recordedArgv[recordedArgv.indexOf('--allowedTools') + 1]).toBe('mcp__corvus__*')
    expect(recordedArgv[recordedArgv.indexOf('--setting-sources') + 1]).toBe('')
    expect(recordedArgv[recordedArgv.indexOf('--append-system-prompt') + 1]).toBe('You are Corvus.')
    expect(recordedArgv[recordedArgv.indexOf('--model') + 1]).toBe('sonnet')

    const mcpConfigRaw = recordedArgv[recordedArgv.indexOf('--mcp-config') + 1]
    expect(mcpConfigRaw).toBeDefined()
    expect(JSON.parse(mcpConfigRaw ?? '')).toEqual({
      mcpServers: {
        corvus: {
          command: TEST_MCP.command,
          args: TEST_MCP.args,
          env: TEST_MCP.env,
        },
      },
    })

    expect(recordedArgv).not.toContain('--bare')
    expect(recordedArgv).not.toContain('--permission-mode')
    expect(recordedArgv).not.toContain('bypassPermissions')
    expect(recordedArgv).not.toContain('--resume')

    const firstEvent = events[0]
    expect(firstEvent?.type).toBe('session')
    if (firstEvent?.type !== 'session') throw new Error('Expected session event')
    expect(firstEvent.sessionId).toMatch(UUID_RE)
    expect(recordedArgv[recordedArgv.indexOf('--session-id') + 1]).toBe(firstEvent.sessionId)

    expect(events).toEqual([
      { type: 'session', sessionId: firstEvent.sessionId },
      { type: 'model', model: 'claude-opus-5-5' },
      { type: 'thinking', text: 'Search the notes first.' },
      { type: 'text', text: 'Let me search your notes.' },
      {
        type: 'tool_call',
        id: 'toolu_1',
        name: 'search',
        input: { query: 'page tables' },
      },
      {
        type: 'tool_result',
        id: 'toolu_1',
        output: 'notes:vm.md#L1-5\nPage tables map virtual to physical.',
        isError: false,
      },
      { type: 'text', text: 'Found it in notes:vm.md#L1-5.' },
      { type: 'done', status: 'completed', durationMs: 321 },
    ])
  })

  it('omits --model when model is default or undefined', async () => {
    const dir = await tempDir('corvus-claude-nomodel-')
    const argvFile = join(dir, 'argv.json')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', { argvFile, lines: [OK_RESULT] })
    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    await collect(provider.turn({ prompt: 'No model', system: 'System', history: [] }))
    expect(await readArgv(argvFile)).not.toContain('--model')

    await collect(
      provider.turn({ prompt: 'Default model', system: 'System', history: [], model: 'default' }),
    )
    expect(await readArgv(argvFile)).not.toContain('--model')
  })

  it('passes --effort and --fast-mode when set and omits them when absent or default', async () => {
    const dir = await tempDir('corvus-claude-effort-fast-')
    const argvFile = join(dir, 'argv.json')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', { argvFile, lines: [OK_RESULT] })
    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    await collect(
      provider.turn({
        prompt: 'High effort fast',
        system: 'System',
        history: [],
        effort: 'high',
        fastMode: true,
      }),
    )
    let recordedArgv = await readArgv(argvFile)
    expect(recordedArgv[recordedArgv.indexOf('--effort') + 1]).toBe('high')
    expect(recordedArgv[recordedArgv.indexOf('--fast-mode') + 1]).toBe('on')

    await collect(
      provider.turn({
        prompt: 'Default effort no fast',
        system: 'System',
        history: [],
        effort: 'default',
        fastMode: false,
      }),
    )
    recordedArgv = await readArgv(argvFile)
    expect(recordedArgv).not.toContain('--effort')
    expect(recordedArgv).not.toContain('--fast-mode')

    await collect(provider.turn({ prompt: 'No effort no fast', system: 'System', history: [] }))
    recordedArgv = await readArgv(argvFile)
    expect(recordedArgv).not.toContain('--effort')
    expect(recordedArgv).not.toContain('--fast-mode')
  })

  it('uses --resume without emitting a new session event', async () => {
    const dir = await tempDir('corvus-claude-resume-')
    const argvFile = join(dir, 'argv.json')
    const existingSession = '11111111-2222-4333-8444-555555555555'

    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', {
      argvFile,
      lines: [
        {
          type: 'assistant',
          session_id: existingSession,
          message: { role: 'assistant', content: [{ type: 'text', text: 'Resumed reply.' }] },
        },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          duration_ms: 55,
          result: 'Resumed reply.',
          session_id: existingSession,
        },
      ],
    })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const events = await collect(
      provider.turn({
        prompt: 'Follow-up question',
        system: 'System prompt',
        history: [{ role: 'user', content: 'Old turn' }],
        resume: existingSession,
      }),
    )

    const recordedArgv = await readArgv(argvFile)
    expect(recordedArgv[recordedArgv.indexOf('--resume') + 1]).toBe(existingSession)
    expect(recordedArgv).not.toContain('--session-id')
    expect(await readPrompt(argvFile)).toBe('Follow-up question')
    expect(events.some((ev) => ev.type === 'session')).toBe(false)
    expect(events).toEqual([
      { type: 'text', text: 'Resumed reply.' },
      { type: 'done', status: 'completed', durationMs: 55 },
    ])
  })

  it('replays history in the prompt when starting a fresh session with prior history', async () => {
    const dir = await tempDir('corvus-claude-history-')
    const argvFile = join(dir, 'argv.json')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', { argvFile, lines: [OK_RESULT] })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    await collect(
      provider.turn({
        prompt: 'What did we just discuss?',
        system: 'System',
        history: [
          { role: 'user', content: 'Explain TLB' },
          { role: 'assistant', content: 'A TLB caches page table entries.' },
        ],
      }),
    )

    expect(await readArgv(argvFile)).not.toContain('What did we just discuss?')
    const promptArg = await readPrompt(argvFile)
    expect(promptArg).toContain('Explain TLB')
    expect(promptArg).toContain('A TLB caches page table entries.')
    expect(promptArg).toContain('What did we just discuss?')
  })

  it('sends a prompt longer than one argument may be (128 KiB) on stdin', async () => {
    const dir = await tempDir('corvus-claude-long-')
    const argvFile = join(dir, 'argv.json')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', { argvFile, lines: [OK_RESULT] })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const long = 'lorem ipsum dolor '.repeat(10_000)
    const events = await collect(provider.turn({ prompt: long, system: 'System', history: [] }))

    expectTerminalDone(events, 'completed')
    expect(await readPrompt(argvFile)).toBe(long)
  })

  it('reports failed done with stderr tail, result error, and failed MCP status', async () => {
    const dir = await tempDir('corvus-claude-fail-')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', {
      stderr: Array.from({ length: 25 }, (_, i) => `stderr-line-${i + 1}`),
      lines: [
        {
          type: 'system',
          subtype: 'init',
          mcp_servers: [{ name: 'corvus', status: 'failed', error: 'spawn ENOENT' }],
        },
        {
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          duration_ms: 88,
          result: 'Tool execution failed',
        },
      ],
      exitCode: 1,
    })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const events = await collect(
      provider.turn({ prompt: 'Run failing turn', system: 'System', history: [] }),
    )

    const done = expectTerminalDone(events, 'failed')
    expect(done.durationMs).toBe(88)
    expect(done.error).toContain('Tool execution failed')
    expect(done.error).toContain('error_during_execution')
    expect(done.error).toContain('MCP server "corvus" status: failed (spawn ENOENT)')
    expect(done.error).toContain('exit code 1')
    expect(done.error).toContain('stderr-line-25')
    expect(done.error).toContain('stderr-line-6')
    expect(done.error).not.toContain('stderr-line-1\n')
  })

  it('surfaces a clear session-not-found error when resume fails with missing session', async () => {
    const dir = await tempDir('corvus-claude-missing-session-')
    const missingId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', {
      stderr: `No conversation found with session ID: ${missingId}\n`,
      exitCode: 1,
    })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })
    const events = await collect(
      provider.turn({
        prompt: 'Continue',
        system: 'System',
        history: [],
        resume: missingId,
      }),
    )

    const done = expectTerminalDone(events, 'failed')
    expect(done.error).toContain(`Session '${missingId}' not found`)
  })

  it('aborts mid-stream, emits interrupted done, and kills the child process', async () => {
    const dir = await tempDir('corvus-claude-abort-')
    const pidFile = join(dir, 'child.pid')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', {
      pidFile,
      lines: [
        {
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Starting...' }] },
        },
      ],
      hang: true,
    })

    const controller = new AbortController()
    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    const events: ChatEvent[] = []
    for await (const event of provider.turn({
      prompt: 'Sleep forever',
      system: 'System',
      history: [],
      signal: controller.signal,
    })) {
      events.push(event)
      if (event.type === 'text') {
        controller.abort()
      }
    }

    const childPid = Number((await waitForFile(pidFile)).trim())
    expect(Number.isInteger(childPid)).toBe(true)
    expect(isProcessAlive(childPid)).toBe(false)
    expectTerminalDone(events, 'interrupted')
  })

  it('kills the child process when the consumer breaks out of iteration early', async () => {
    const dir = await tempDir('corvus-claude-break-')
    const pidFile = join(dir, 'child.pid')
    const fakeBin = await writeFakeNdjsonCli(dir, 'fake-claude', {
      pidFile,
      lines: [
        {
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Chunk 1' }] },
        },
      ],
      hang: true,
    })

    const provider = createClaudeCodeProvider({ mcp: TEST_MCP, bin: fakeBin, workDir: dir })

    const seen: ChatEvent[] = []
    for await (const event of provider.turn({
      prompt: 'Break early',
      system: 'System',
      history: [],
    })) {
      seen.push(event)
      if (event.type === 'text') {
        break
      }
    }

    expect(seen.some((e) => e.type === 'text')).toBe(true)
    const childPid = Number((await waitForFile(pidFile)).trim())
    expect(Number.isInteger(childPid)).toBe(true)
    expect(isProcessAlive(childPid)).toBe(false)
  })
})

describe('partial messages', () => {
  const line = (event: Record<string, unknown>) => JSON.stringify({ type: 'stream_event', event })
  const parse = (lines: string[]) => {
    const state = createStreamState()
    return lines.flatMap((l) => parseNdjsonLine(l, state))
  }

  it('streams text as written and skips the complete block that repeats it', () => {
    const events = parse([
      line({ type: 'message_start' }),
      line({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      line({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Owls ' } }),
      line({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hunt.' } }),
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Owls hunt.' }] },
      }),
      line({ type: 'content_block_stop', index: 0 }),
    ])
    expect(events).toEqual([
      { type: 'text', text: 'Owls ' },
      { type: 'text', text: 'hunt.' },
    ])
  })

  it('emits the rest of a block whose deltas stopped short, and whole blocks without deltas', () => {
    const events = parse([
      line({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Owl' } }),
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Owls.' }] },
      }),
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Next.' }] },
      }),
    ])
    expect(events).toEqual([
      { type: 'text', text: 'Owl' },
      { type: 'text', text: 's.' },
      { type: 'text', text: 'Next.' },
    ])
  })

  it('reports a tool call’s input as it grows, about every kilobyte', () => {
    const chunk = 'x'.repeat(400)
    const delta = (index: number) =>
      line({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: chunk },
      })
    const events = parse([
      line({ type: 'message_start' }),
      line({
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'mcp__corvus__render_explorer' },
      }),
      ...Array.from({ length: 6 }, () => delta(1)),
      line({ type: 'content_block_stop', index: 1 }),
      delta(1),
    ])
    expect(events).toEqual([
      { type: 'tool_input', id: 'toolu_1', name: 'render_explorer', chars: 0 },
      { type: 'tool_input', id: 'toolu_1', name: 'render_explorer', chars: 1200 },
      { type: 'tool_input', id: 'toolu_1', name: 'render_explorer', chars: 2400 },
    ])
  })
})

describe('NDJSON parser characterization', () => {
  it('extracts tool_result output preserving exact local behavior on non-text items and objects', () => {
    const parseResult = (content: unknown, isError?: boolean) => {
      const state = createStreamState()
      return parseNdjsonLine(
        JSON.stringify({
          type: 'user',
          message: {
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'tu_1',
                content,
                ...(isError !== undefined ? { is_error: isError } : {}),
              },
            ],
          },
        }),
        state,
      )
    }

    expect(parseResult('plain text')).toEqual([
      { type: 'tool_result', id: 'tu_1', output: 'plain text', isError: false },
    ])
    expect(
      parseResult([
        'raw',
        { type: 'text', text: 'first' },
        { text: 'missing-type' },
        { type: 'image', data: 'abc' },
        { type: 'text', text: 'second' },
      ]),
    ).toEqual([{ type: 'tool_result', id: 'tu_1', output: 'raw\nfirst\nsecond', isError: false }])
    expect(parseResult(null, true)).toEqual([
      { type: 'tool_result', id: 'tu_1', output: '', isError: true },
    ])
    expect(parseResult(undefined)).toEqual([
      { type: 'tool_result', id: 'tu_1', output: '', isError: false },
    ])
    expect(parseResult({ type: 'text', text: 'object-not-array' })).toEqual([
      {
        type: 'tool_result',
        id: 'tu_1',
        output: '{"type":"text","text":"object-not-array"}',
        isError: false,
      },
    ])
  })

  it('caps malformed lines at 20 and keeps the most recent ones', () => {
    const state = createStreamState()
    for (let i = 1; i <= 25; i++) {
      expect(parseNdjsonLine(`bad-line-${i}`, state)).toEqual([])
    }
    expect(state.malformedLines).toHaveLength(20)
    expect(state.malformedLines[0]).toBe('bad-line-6')
    expect(state.malformedLines[19]).toBe('bad-line-25')
  })

  it('emits model from assistant message if init had none, and only once', () => {
    const state = createStreamState()
    expect(parseNdjsonLine(JSON.stringify({ type: 'system', subtype: 'init' }), state)).toEqual([])
    expect(
      parseNdjsonLine(
        JSON.stringify({
          type: 'assistant',
          message: { model: 'claude-sonnet-5-5', content: [] },
        }),
        state,
      ),
    ).toEqual([{ type: 'model', model: 'claude-sonnet-5-5' }])
    expect(
      parseNdjsonLine(
        JSON.stringify({
          type: 'assistant',
          message: { model: 'claude-opus-5-5', content: [] },
        }),
        state,
      ),
    ).toEqual([])
  })
})

describe('Claude Code detect() detail strings', () => {
  it('returns exact not-found and failure detail messages', async () => {
    const dir = await tempDir('corvus-claude-detect-')
    const missingBin = join(dir, 'no-such-claude')
    const missing = await createClaudeCodeProvider({
      mcp: TEST_MCP,
      bin: missingBin,
      workDir: dir,
    }).detect()
    expect(missing).toEqual({
      available: false,
      detail: `Claude Code CLI ('${missingBin}') not found in PATH`,
    })

    const failBin = await writeFakeNdjsonCli(dir, 'fail-claude', {
      stderr: 'auth broken\n',
      exitCode: 2,
    })
    const failed = await createClaudeCodeProvider({
      mcp: TEST_MCP,
      bin: failBin,
      workDir: dir,
    }).detect()
    expect(failed).toEqual({
      available: false,
      detail: `Failed to run '${failBin} --version': auth broken`,
    })
  })
})

describe('provider registry', () => {
  it('builds defaultMcpLaunch pointing at cli.ts with CORVUS_DATA_DIR', () => {
    const launch = defaultMcpLaunch('/tmp/corvus-data')
    expect(launch.command).toBe(process.execPath)
    expect(launch.args).toHaveLength(2)
    expect(isAbsolute(launch.args[0] ?? '')).toBe(true)
    expect(launch.args[0]?.endsWith('/apps/server/src/cli.ts')).toBe(true)
    expect(launch.args[1]).toBe('mcp')
    expect(launch.env).toEqual({ CORVUS_DATA_DIR: '/tmp/corvus-data' })
  })

  it('listProviders returns all four harness providers in order', () => {
    const providers = listProviders({ mcp: TEST_MCP, workDir: '/tmp/work' })
    expect(providers.map((p) => p.id)).toEqual(['claude-code', 'codex', 'gemini', 'grok'])
  })

  it('pickProvider selects preferred, CORVUS_PROVIDER env, or first available and reports details on failure', async () => {
    const unavailableA = createFakeProvider({
      id: 'a',
      label: 'Provider A',
      detect: { available: false, detail: 'missing a' },
    })
    const availableB = createFakeProvider({
      id: 'b',
      label: 'Provider B',
      detect: { available: true, detail: 'v1.0' },
    })
    const availableD = createFakeProvider({
      id: 'd',
      label: 'Provider D',
      detect: { available: true, detail: 'v2.0' },
    })
    const unavailableC = createFakeProvider({
      id: 'c',
      label: 'Provider C',
      detect: { available: false, detail: 'missing c' },
    })

    expect(await pickProvider([unavailableA, availableB], undefined, {})).toBe(availableB)
    expect(await pickProvider([unavailableA, availableB], 'b', {})).toBe(availableB)
    expect(await pickProvider([availableB, availableD], undefined, { CORVUS_PROVIDER: 'd' })).toBe(
      availableD,
    )
    expect(await pickProvider([availableB, availableD], 'b', { CORVUS_PROVIDER: 'd' })).toBe(
      availableB,
    )

    await expect(pickProvider([unavailableA, availableB], 'unknown', {})).rejects.toThrow(
      /Unknown chat provider 'unknown'/,
    )
    await expect(pickProvider([unavailableA, availableB], 'a', {})).rejects.toThrow(/missing a/)
    await expect(pickProvider([unavailableA, unavailableC], undefined, {})).rejects.toThrow(
      /missing a[\s\S]*missing c/,
    )
  })
})

describe('Claude Code complete()', () => {
  async function fakeClaude(reply: string) {
    const dir = await tempDir('corvus-claude-complete-')
    const log = join(dir, 'log.json')
    const bin = await writeFakeCli(
      dir,
      'claude',
      `import { writeFileSync } from 'node:fs'
let input = ''
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', () => {
  writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input, claudecode: process.env.CLAUDECODE ?? null }))
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-5' }))
  console.log(${JSON.stringify(reply)})
})
`,
    )
    return { bin, dir, log }
  }

  it('sends the images and text as stream-json with no tools and returns the result', async () => {
    const { bin, dir, log } = await fakeClaude(
      JSON.stringify({
        type: 'result',
        is_error: false,
        result: '<page>ok</page>',
        total_cost_usd: 0.02,
      }),
    )
    const provider = createClaudeCodeProvider({ bin, workDir: dir, mcp: TEST_MCP })
    process.env.CLAUDECODE = '1'
    let result: Awaited<ReturnType<NonNullable<ChatProvider['complete']>>>
    try {
      result = await (provider.complete?.({
        system: 'Fix the page.',
        text: 'The page:',
        images: [{ mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) }],
        model: 'sonnet',
      }) ?? Promise.reject(new Error('no complete')))
    } finally {
      delete process.env.CLAUDECODE
    }
    expect(result).toEqual({ text: '<page>ok</page>', model: 'claude-sonnet-5-5', costUsd: 0.02 })
    const seen = JSON.parse(await readFile(log, 'utf8'))
    expect(seen.claudecode).toBeNull()
    expect(seen.args).toEqual(
      expect.arrayContaining([
        '-p',
        '--tools',
        '',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--input-format',
        'stream-json',
      ]),
    )
    expect(
      seen.args.slice(
        seen.args.indexOf('--system-prompt'),
        seen.args.indexOf('--system-prompt') + 2,
      ),
    ).toEqual(['--system-prompt', 'Fix the page.'])
    expect(seen.args.slice(-2)).toEqual(['--model', 'sonnet'])
    const message = JSON.parse(seen.input)
    expect(message.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AQID' } },
      { type: 'text', text: 'The page:' },
    ])
  })

  it('fails with the result text when Claude Code reports an error', async () => {
    const { bin, dir } = await fakeClaude(
      JSON.stringify({ type: 'result', is_error: true, result: 'Credit balance is too low' }),
    )
    const provider = createClaudeCodeProvider({ bin, workDir: dir, mcp: TEST_MCP })
    await expect(provider.complete?.({ system: 's', text: 't' })).rejects.toThrow(
      'Claude Code failed: Credit balance is too low',
    )
  })

  it('reports ENOENT, stderr failure, and abort cancellation', async () => {
    const dir = await tempDir('corvus-claude-complete-err-')
    const missingBin = join(dir, 'missing-claude')
    const missingProvider = createClaudeCodeProvider({
      bin: missingBin,
      workDir: dir,
      mcp: TEST_MCP,
    })
    await expect(missingProvider.complete?.({ system: 's', text: 't' })).rejects.toThrow(
      `Claude Code CLI ('${missingBin}') not found in PATH`,
    )

    const crashBin = await writeFakeNdjsonCli(dir, 'crash-claude', {
      stderr: 'boom line\n',
      exitCode: 1,
    })
    const crashProvider = createClaudeCodeProvider({ bin: crashBin, workDir: dir, mcp: TEST_MCP })
    await expect(crashProvider.complete?.({ system: 's', text: 't' })).rejects.toThrow(
      'Claude Code failed: boom line',
    )

    const pidFile = join(dir, 'hang.pid')
    const hangBin = await writeFakeNdjsonCli(dir, 'hang-claude', { pidFile, hang: true })
    const hangProvider = createClaudeCodeProvider({ bin: hangBin, workDir: dir, mcp: TEST_MCP })
    const ac = new AbortController()
    const pending = hangProvider.complete?.({ system: 's', text: 't', signal: ac.signal })
    await waitForFile(pidFile)
    ac.abort()
    await expect(pending).rejects.toThrow('Cancelled')
  })
})
