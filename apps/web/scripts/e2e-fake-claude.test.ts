import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import {
  answerChunks,
  answerFor,
  CREATE_CALL,
  completeLines,
  EDIT_CALL,
  editFailure,
  fakeClaudeMode,
  finishLines,
  firstRef,
  HANG_PID_FILE,
  isRecord,
  planFor,
  SEARCH_CALL,
  SMOKE_CREATE,
  SMOKE_CREATE_ANSWER,
  SMOKE_CREATE_REQUEST,
  SMOKE_EDIT,
  SMOKE_EDIT_ANSWER,
  SMOKE_EDIT_REQUEST,
  SMOKE_OVERVIEW,
  SMOKE_STOP_PARTIAL,
  SMOKE_STOP_REQUEST,
  searchFailure,
  toolLines,
  turnAnswer,
} from './e2e-fake-claude.logic.ts'

const run = promisify(execFile)
const repoRoot = join(import.meta.dirname, '..', '..', '..')
const cli = join(repoRoot, 'apps', 'server', 'src', 'cli.ts')
const fakeClaude = join(import.meta.dirname, 'e2e-fake-claude.ts')
const NOTE_TEXT = '# Photosynthesis\n\nChlorophyll absorbs mostly blue and red light.\n'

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

describe('the turn plan', () => {
  it('edits or starts a note only when asked to, hangs on the walk-through, else searches', () => {
    expect(planFor('What light does chlorophyll absorb?')).toEqual({
      call: SEARCH_CALL,
      hang: false,
    })
    expect(planFor(JSON.stringify({ message: { content: SMOKE_EDIT_REQUEST } }))).toEqual({
      call: EDIT_CALL,
      hang: false,
    })
    expect(planFor(`x ${SMOKE_CREATE_REQUEST}`)).toEqual({ call: CREATE_CALL, hang: false })
    expect(planFor(SMOKE_STOP_REQUEST)).toEqual({ call: SEARCH_CALL, hang: true })
  })

  const edited =
    'edit e1a2b3: edited notes:notes/photosynthesis.md#L3-4 (+2 −1)\nThe learner sees it under your answer.'
  const created = 'edit e4c5d6: created notes:notes/herons.md (+3 −0)\nThe learner sees it.'

  it('answers an edit only when the tool reports one', () => {
    const edit = { call: EDIT_CALL, hang: false }
    expect(editFailure(EDIT_CALL, { output: edited, isError: false })).toBeNull()
    expect(turnAnswer(edit, { output: edited, isError: false })).toEqual({
      answer: SMOKE_EDIT_ANSWER,
    })
    expect(turnAnswer(edit, { output: 'Not edited: unknown source', isError: true })).toEqual({
      failure: expect.stringMatching(/edit_file call failed: Not edited/),
    })
    expect(editFailure(EDIT_CALL, { output: 'nothing changed', isError: false })).toMatch(
      /reported nothing edited/,
    )
  })

  it('answers a new note only when the tool reports it created', () => {
    const create = { call: CREATE_CALL, hang: false }
    expect(turnAnswer(create, { output: created, isError: false })).toEqual({
      answer: SMOKE_CREATE_ANSWER,
    })
    expect(editFailure(CREATE_CALL, { output: edited, isError: false })).toMatch(
      /write_file call reported nothing created/,
    )
    expect(turnAnswer(create, { output: 'Not edited: exists', isError: true })).toEqual({
      failure: expect.stringMatching(/write_file call failed/),
    })
  })

  it('answers a search with the first ref it found', () => {
    const output = 'notes:a.md#L1  [work]  A'
    const search = { call: SEARCH_CALL, hang: false }
    expect(turnAnswer(search, { output, isError: false })).toEqual({
      answer: answerFor('notes:a.md#L1'),
    })
    expect(turnAnswer(search, { output: 'No results', isError: false })).toEqual({
      failure: expect.stringMatching(/returned no ref/),
    })
  })

  it('starts the walk-through only after a search that found something', () => {
    const hang = { call: SEARCH_CALL, hang: true }
    expect(turnAnswer(hang, { output: 'notes:a.md#L1  [work]  A', isError: false })).toEqual({
      answer: SMOKE_STOP_PARTIAL,
    })
    expect(turnAnswer(hang, { output: 'No results', isError: false })).toEqual({
      failure: expect.stringMatching(/returned no ref/),
    })
  })
})

describe('stream lines', () => {
  it('streams the whole answer in chunks', () => {
    const answer = answerFor('notes:a.md#L1')
    expect(answerChunks(answer).join('')).toBe(answer)
    expect(answerChunks(answer).length).toBeGreaterThan(3)
  })

  it('reports the tool call and its result under the session id', () => {
    const [init, call, result] = toolLines('s1', SEARCH_CALL, { output: 'hits', isError: false })
    expect(init).toMatchObject({ type: 'system', subtype: 'init', session_id: 's1' })
    expect(call).toMatchObject({
      message: { content: [{ type: 'tool_use', name: 'mcp__corvus__search' }] },
    })
    expect(result).toMatchObject({
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'toolu_smoke_search', is_error: false }],
      },
    })
    expect(toolLines('s1', EDIT_CALL, { output: 'x', isError: true })[1]).toMatchObject({
      message: {
        content: [
          { name: 'mcp__corvus__edit_file', input: SMOKE_EDIT, id: 'toolu_smoke_edit_file' },
        ],
      },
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

  async function seededNotebook(): Promise<{
    config: string
    note: string
    env: NodeJS.ProcessEnv
  }> {
    root = await mkdtemp(join(tmpdir(), 'corvus-fake-claude-'))
    const dataDir = join(root, 'data')
    const env: NodeJS.ProcessEnv = { ...process.env, CORVUS_DATA_DIR: dataDir }
    delete env.CORVUS_NOTEBOOK
    const corvus = (...args: string[]) => run(process.execPath, [cli, ...args], { env })
    const note = join(root, 'notes', 'notes', 'photosynthesis.md')
    await mkdir(join(root, 'notes', 'notes'), { recursive: true })
    await writeFile(note, NOTE_TEXT)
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
    return { config, note, env }
  }

  async function fakeTurn(
    config: string,
    env: NodeJS.ProcessEnv,
    prompt: string,
  ): Promise<unknown[]> {
    const child = run(
      process.execPath,
      [fakeClaude, '-p', '--mcp-config', config, '--session-id', 's1'],
      { env },
    )
    child.child.stdin?.end(prompt)
    const { stdout } = await child
    return stdout
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line))
  }

  it('answers a turn through the real corvus mcp', { timeout: 60_000 }, async () => {
    const { config, env } = await seededNotebook()
    const lines = await fakeTurn(config, env, 'What light does chlorophyll absorb?')
    expect(lines.map(deltaText).join('')).toBe(answerFor('notes:notes/photosynthesis.md#L1-3'))
    expect(lines.at(-1)).toMatchObject({ type: 'result', subtype: 'success', session_id: 's1' })
  })

  it('edits the note through the real corvus mcp when asked to', { timeout: 60_000 }, async () => {
    const { config, note, env } = await seededNotebook()
    const lines = await fakeTurn(config, env, SMOKE_EDIT_REQUEST)
    expect(lines.map(deltaText).join('')).toBe(SMOKE_EDIT_ANSWER)
    expect(JSON.stringify(lines)).toMatch(/edit e[0-9a-f]+: edited notes:notes\/photosynthesis\.md/)
    expect(lines.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
    expect(await readFile(note, 'utf8')).toBe(NOTE_TEXT.replace(SMOKE_EDIT.old, SMOKE_EDIT.new))

    await writeFile(note, '# Photosynthesis\n')
    expect((await fakeTurn(config, env, SMOKE_EDIT_REQUEST)).at(-1)).toMatchObject({
      type: 'result',
      subtype: 'error_during_execution',
      result: expect.stringMatching(/edit_file call failed: Not edited/),
    })
  })

  it('creates a note through the real corvus mcp when asked to', { timeout: 60_000 }, async () => {
    const { config, note, env } = await seededNotebook()
    const lines = await fakeTurn(config, env, SMOKE_CREATE_REQUEST)
    expect(lines.map(deltaText).join('')).toBe(SMOKE_CREATE_ANSWER)
    expect(JSON.stringify(lines)).toMatch(/edit e[0-9a-f]+: created notes:notes\/herons\.md/)
    const created = join(note, '..', 'herons.md')
    expect(await readFile(created, 'utf8')).toBe(SMOKE_CREATE.content)

    expect((await fakeTurn(config, env, SMOKE_CREATE_REQUEST)).at(-1)).toMatchObject({
      subtype: 'error_during_execution',
      result: expect.stringMatching(/write_file call failed/),
    })
  })

  it('streams the start of the walk-through, notes its pid and waits to be stopped', {
    timeout: 60_000,
  }, async () => {
    const { config, env } = await seededNotebook()
    const fakeDir = await mkdtemp(join(tmpdir(), 'corvus-fake-claude-pid-'))
    onTestFinished(() => rm(fakeDir, { recursive: true, force: true }))
    const child = spawn(
      process.execPath,
      [fakeClaude, '-p', '--mcp-config', config, '--session-id', 's1'],
      { env: { ...env, E2E_FAKE_CLAUDE_DIR: fakeDir }, stdio: ['pipe', 'pipe', 'inherit'] },
    )
    const exited = new Promise<NodeJS.Signals | null>((resolve) =>
      child.once('exit', (_code, signal) => resolve(signal)),
    )
    const lines: unknown[] = []
    createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)))
    child.stdin.end(SMOKE_STOP_REQUEST)
    const pidFile = join(fakeDir, HANG_PID_FILE)
    const streamed = () => lines.map(deltaText).join('')
    try {
      const deadline = Date.now() + 30_000
      while (!(existsSync(pidFile) && streamed() === SMOKE_STOP_PARTIAL)) {
        if (Date.now() > deadline) throw new Error(`No pid file; streamed ${streamed()}`)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(await readFile(pidFile, 'utf8')).toBe(String(child.pid))
      expect(lines.some((line) => isRecord(line) && line.type === 'result')).toBe(false)
      expect(child.exitCode).toBeNull()
    } finally {
      child.kill('SIGTERM')
    }
    expect(await exited).toBe('SIGTERM')
  })
})
