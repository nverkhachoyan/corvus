import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { createFakeProvider } from '@corvus/provider-testing/fake'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb, openMemoryDb } from '../store/db.ts'
import { CUT_OFF_REASON, recoverTurnDrafts, STALE_DRAFT_MS, startTurnDraft } from './drafts.ts'
import { addMessage, createThread, deleteThread, getMessages } from './threads.ts'
import { runChatTurn } from './turn.ts'

const dirs: string[] = []
const dbs: DatabaseSync[] = []

function memoryDb(): DatabaseSync {
  const db = openMemoryDb()
  dbs.push(db)
  return db
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, open: () => resolve() }
}

function fakeProvider() {
  return createFakeProvider({
    id: 'fake',
    label: 'Fake',
    detect: { available: true, detail: 'fake' },
    models: [{ id: 'default', label: 'Default' }],
  })
}

function draftRows(db: DatabaseSync) {
  return db.prepare('SELECT thread_id, content, events_json FROM turn_drafts').all()
}

const editCall = {
  type: 'tool_call',
  id: 't1',
  name: 'mcp__corvus__edit_file',
  input: { ref: 'notes:a.md' },
} as const
const editResult = { type: 'tool_result', id: 't1', output: 'Edited', isError: false } as const

function plantDraft(
  db: DatabaseSync,
  threadId: string,
  row: { host: string; pid: number; at: number; content?: string; eventsJson?: string | null },
) {
  db.prepare(
    `INSERT INTO turn_drafts (id, thread_id, token, host, pid, heartbeat_ms, content, events_json,
       model, effort, fast_mode, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
  ).run(
    `draft-${row.pid}-${row.at}`,
    threadId,
    `${row.host}/${row.pid}/other`,
    row.host,
    row.pid,
    row.at,
    row.content ?? 'Half an answer',
    row.eventsJson === undefined ? JSON.stringify([editCall, editResult]) : row.eventsJson,
    'model-x',
    new Date(row.at).toISOString(),
  )
}

async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''])
  await new Promise((resolve) => child.once('exit', resolve))
  if (child.pid === undefined) throw new Error('No pid for the child')
  return child.pid
}

async function until<T>(read: () => T | undefined, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('Timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe('turn drafts', () => {
  it('keeps what a running turn has streamed, and drops it when the answer is saved', async () => {
    const db = memoryDb()
    const provider = fakeProvider()
    const thread = createThread(db, { notebookId: 'default' })
    const held = gate()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'So far' }
      yield editCall
      yield editResult
      await held.promise
      yield { type: 'text', text: ', and done.' }
      yield { type: 'done', status: 'completed' }
    })
    const turn = runChatTurn(db, provider, thread.id, 'Explain it')

    const draft = await until(() => draftRows(db)[0])
    expect(draft).toMatchObject({ thread_id: thread.id, content: 'So far' })
    expect(JSON.parse(String(draft.events_json))).toEqual([
      expect.objectContaining({ type: 'tool_call', id: 't1' }),
      expect.objectContaining({ type: 'tool_result', id: 't1' }),
    ])
    expect(recoverTurnDrafts(db)).toEqual([])

    held.open()
    await turn
    expect(draftRows(db)).toEqual([])
    expect(getMessages(db, thread.id).map((m) => [m.role, m.content])).toEqual([
      ['user', 'Explain it'],
      ['assistant', 'So far, and done.'],
    ])
  })

  it("keeps no draft of a stopped turn that wrote nothing, or of a deleted chat's turn", async () => {
    const db = memoryDb()
    const provider = fakeProvider()
    const thread = createThread(db, { notebookId: 'default' })
    provider.scriptedTurns.push(async function* () {
      yield { type: 'done', status: 'interrupted' }
    })
    await runChatTurn(db, provider, thread.id, 'Hello')
    expect(draftRows(db)).toEqual([])

    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'partial' }
      await new Promise((resolve) => setTimeout(resolve, 1_100))
      deleteThread(db, thread.id)
      yield { type: 'text', text: ' more' }
      yield { type: 'done', status: 'interrupted' }
    })
    await runChatTurn(db, provider, thread.id, 'Again')
    expect(draftRows(db)).toEqual([])
  })

  it('turns a draft whose process is gone into a stopped answer', async () => {
    const db = memoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'Explain it' })
    const at = Date.now() - 5_000
    plantDraft(db, thread.id, { host: hostname(), pid: await deadPid(), at })

    const [message] = recoverTurnDrafts(db)
    expect(message).toMatchObject({
      role: 'assistant',
      content: 'Half an answer',
      model: 'model-x',
      createdAt: new Date(at).toISOString(),
    })
    expect(getMessages(db, thread.id).at(-1)?.events).toEqual([
      editCall,
      editResult,
      { type: 'done', status: 'interrupted', error: CUT_OFF_REASON },
    ])
    expect(draftRows(db)).toEqual([])
    expect(recoverTurnDrafts(db)).toEqual([])
  })

  it("leaves a live process's draft alone until its heartbeat goes stale", async () => {
    const db = memoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    const now = Date.now()
    plantDraft(db, thread.id, { host: 'elsewhere', pid: 1, at: now })
    expect(recoverTurnDrafts(db, { now })).toEqual([])
    expect(recoverTurnDrafts(db, { now: now + STALE_DRAFT_MS + 1 })).toHaveLength(1)
  })

  it("keeps a turn's own ending, and drops a draft with nothing to keep", async () => {
    const db = memoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    const pid = await deadPid()
    plantDraft(db, thread.id, {
      host: hostname(),
      pid,
      at: 1,
      content: 'Whole answer',
      eventsJson: JSON.stringify([{ type: 'done', status: 'completed' }]),
    })
    plantDraft(db, thread.id, { host: hostname(), pid, at: 2, content: '', eventsJson: null })
    expect(recoverTurnDrafts(db).map((m) => [m.content, m.events])).toEqual([
      ['Whole answer', [{ type: 'done', status: 'completed' }]],
    ])
    expect(draftRows(db)).toEqual([])
  })

  it('recovers a draft this process stopped writing, but not one it is still writing', async () => {
    const db = memoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    const draft = startTurnDraft(db, thread.id, { fastMode: false })
    draft.update('Started', [])
    await until(() => draftRows(db)[0])
    expect(recoverTurnDrafts(db)).toEqual([])
    draft.update('Started, then', [])
    draft.close()
    expect(recoverTurnDrafts(db).map((m) => m.content)).toEqual(['Started, then'])
  })

  it('puts a cut-off answer back before the next question', async () => {
    const db = memoryDb()
    const provider = fakeProvider()
    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'First' })
    plantDraft(db, thread.id, { host: hostname(), pid: await deadPid(), at: Date.now() })
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Second answer' }
      yield { type: 'done', status: 'completed' }
    })
    await runChatTurn(db, provider, thread.id, 'Second')
    expect(getMessages(db, thread.id).map((m) => m.content)).toEqual([
      'First',
      'Half an answer',
      'Second',
      'Second answer',
    ])
  })

  it('goes with its chat when the chat is deleted', () => {
    const db = memoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    plantDraft(db, thread.id, { host: 'elsewhere', pid: 1, at: Date.now() })
    deleteThread(db, thread.id)
    expect(draftRows(db)).toEqual([])
  })

  it('keeps the answer of a turn whose process is killed mid-stream', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'corvus-drafts-'))
    dirs.push(dataDir)
    const db = openDb(dataDir)
    dbs.push(db)
    const thread = createThread(db, { notebookId: 'default' })
    const href = (path: string) => JSON.stringify(new URL(path, import.meta.url).href)
    const script =
      `import { runChatTurn } from ${href('./turn.ts')}\n` +
      `import { openDb } from ${href('../store/db.ts')}\n` +
      `setInterval(() => {}, 1000)\n` +
      `const provider = { id: 'fake', listModels: async () => [], async *turn() {\n` +
      `  yield ${JSON.stringify({ type: 'text', text: 'Half an ans' })}\n` +
      `  yield ${JSON.stringify(editCall)}\n` +
      `  yield ${JSON.stringify(editResult)}\n` +
      `  await new Promise(() => {})\n` +
      `} }\n` +
      `await runChatTurn(openDb(${JSON.stringify(dataDir)}), provider, ${JSON.stringify(thread.id)}, 'Explain it')\n`
    const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    const exited = new Promise((resolve) => child.once('exit', resolve))
    try {
      await until(() => {
        const row = draftRows(db)[0]
        return typeof row?.events_json === 'string' && row.events_json.includes('tool_result')
          ? row
          : undefined
      }, 20_000)
      expect(recoverTurnDrafts(db)).toEqual([])
    } finally {
      child.kill('SIGKILL')
      await exited
    }

    recoverTurnDrafts(db)
    const messages = getMessages(db, thread.id)
    expect(messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Explain it'],
      ['assistant', 'Half an ans'],
    ])
    expect(messages[1]?.events).toEqual([
      expect.objectContaining(editCall),
      expect.objectContaining(editResult),
      { type: 'done', status: 'interrupted', error: CUT_OFF_REASON },
    ])
  }, 30_000)
})
