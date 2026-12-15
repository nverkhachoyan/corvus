import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  answerChunks,
  answerFor,
  completeLines,
  fakeClaudeMode,
  finishLines,
  firstRef,
  isRecord,
  SMOKE_OVERVIEW,
  searchFailure,
  toolLines,
} from './e2e-fake-claude.logic.ts'

const run = promisify(execFile)
const repoRoot = join(import.meta.dirname, '..', '..', '..')
const cli = join(repoRoot, 'apps', 'server', 'src', 'cli.ts')
const fakeClaude = join(import.meta.dirname, 'e2e-fake-claude.ts')

function deltaText(line: unknown): string {
  if (!isRecord(line) || !isRecord(line.event) || !isRecord(line.event.delta)) return ''
  return typeof line.event.delta.text === 'string' ? line.event.delta.text : ''
}

const mcpConfig = JSON.stringify({
  mcpServers: {
    corvus: { command: '/usr/bin/node', args: ['cli.ts', 'mcp'], env: { CORVUS_DATA_DIR: '/d' } },
  },
})

describe('fakeClaudeMode', () => {
  it('tells a version check, a turn, a completion and the model probe apart', () => {
    expect(fakeClaudeMode(['--version'])).toEqual({ kind: 'version' })
    expect(
      fakeClaudeMode([
        '-p',
        '--mcp-config',
        mcpConfig,
        '--append-system-prompt',
        'x',
        '--session-id',
        's1',
      ]),
    ).toEqual({
      kind: 'turn',
      sessionId: 's1',
      mcp: { command: '/usr/bin/node', args: ['cli.ts', 'mcp'], env: { CORVUS_DATA_DIR: '/d' } },
    })
    expect(fakeClaudeMode(['-p', '--mcp-config', mcpConfig, '--resume', 's2'])).toMatchObject({
      kind: 'turn',
      sessionId: 's2',
    })
    expect(fakeClaudeMode(['-p', '--system-prompt', 'Write an overview'])).toEqual({
      kind: 'complete',
    })
    expect(fakeClaudeMode(['-p', '--input-format', 'stream-json', '--fast-mode', 'on'])).toEqual({
      kind: 'other',
    })
    expect(fakeClaudeMode(['-p', '--mcp-config', '{not json', '--session-id', 's'])).toEqual({
      kind: 'other',
    })
  })
})

describe('search results', () => {
  const output =
    'notes:notes/photosynthesis.md#L1-3  [work]  Photosynthesis\n  «Chlorophyll» absorbs'

  it('picks the first ref the search printed', () => {
    expect(firstRef(output)).toBe('notes:notes/photosynthesis.md#L1-3')
    expect(firstRef('2 hits\nbook:ch/01.md#L4  [reference]')).toBe('book:ch/01.md#L4')
    expect(firstRef('No results for "chlorophyll"')).toBeNull()
  })

  it('turns a failed or empty search into a reason', () => {
    expect(searchFailure({ output, isError: false })).toBeNull()
    expect(searchFailure({ output: 'Unknown notebook', isError: true })).toMatch(
      /search call failed: Unknown notebook/,
    )
    expect(searchFailure({ output: 'No results', isError: false })).toMatch(/returned no ref/)
  })
})

describe('stream lines', () => {
  it('streams the whole answer in chunks', () => {
    const answer = answerFor('notes:a.md#L1')
    expect(answerChunks(answer).join('')).toBe(answer)
    expect(answerChunks(answer).length).toBeGreaterThan(3)
  })

  it('reports the tool call and its result under the session id', () => {
    const [init, call, result] = toolLines('s1', { output: 'hits', isError: false })
    expect(init).toMatchObject({ type: 'system', subtype: 'init', session_id: 's1' })
    expect(call).toMatchObject({
      message: { content: [{ type: 'tool_use', name: 'mcp__corvus__search' }] },
    })
    expect(result).toMatchObject({
      message: { content: [{ type: 'tool_result', is_error: false }] },
    })
    expect(finishLines('s1', 'Done.', 5).at(-1)).toMatchObject({
      type: 'result',
      subtype: 'success',
      result: 'Done.',
      session_id: 's1',
    })
    expect(completeLines(SMOKE_OVERVIEW).at(-1)).toMatchObject({ result: SMOKE_OVERVIEW })
  })
})

describe('the fake claude CLI', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('answers a turn through the real corvus mcp', { timeout: 60_000 }, async () => {
    root = await mkdtemp(join(tmpdir(), 'corvus-fake-claude-'))
    const dataDir = join(root, 'data')
    const env: NodeJS.ProcessEnv = { ...process.env, CORVUS_DATA_DIR: dataDir }
    delete env.CORVUS_NOTEBOOK
    const corvus = (...args: string[]) => run(process.execPath, [cli, ...args], { env })
    await mkdir(join(root, 'notes', 'notes'), { recursive: true })
    await writeFile(
      join(root, 'notes', 'notes', 'photosynthesis.md'),
      '# Photosynthesis\n\nChlorophyll absorbs mostly blue and red light.\n',
    )
    await corvus('notebook', 'add', 'Smoke', '--id', 'smoke')
    await corvus(
      'source',
      'add',
      'notes',
      join(root, 'notes'),
      '--kind',
      'folder',
      '--notebook',
      'smoke',
    )
    await corvus('index', '--notebook', 'smoke')

    const config = JSON.stringify({
      mcpServers: {
        corvus: {
          command: process.execPath,
          args: [cli, 'mcp'],
          env: { CORVUS_DATA_DIR: dataDir, CORVUS_NOTEBOOK: 'smoke' },
        },
      },
    })
    const child = run(
      process.execPath,
      [fakeClaude, '-p', '--mcp-config', config, '--session-id', 's1'],
      {
        env,
      },
    )
    child.child.stdin?.end('What light does chlorophyll absorb?')
    const { stdout } = await child
    const lines = stdout
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line))
    const text = lines.map(deltaText).join('')
    expect(text).toBe(answerFor('notes:notes/photosynthesis.md#L1-3'))
    expect(lines.at(-1)).toMatchObject({ type: 'result', subtype: 'success', session_id: 's1' })
  })
})
