import type { ExplorerDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from './agent/tools.ts'
import { createThread, getMessages } from './chat/threads.ts'
import {
  boundReport,
  getExplorer,
  htmlSha256,
  insertExplorer,
  readReport,
  recordReport,
  waitForReport,
} from './explorers.ts'
import { createApp } from './http/app.ts'
import type { ChatEvent, ChatProvider, Detection } from './providers/types.ts'
import { openMemoryDb } from './store/index.ts'

const HTML = '<input type="range" id="a"><output class="readout">1</output>'
const BASE = 'http://127.0.0.1:4321'

function renderExplorer() {
  const tool = corvusTools.find((t) => t.name === 'render_explorer')
  if (!tool) throw new Error('render_explorer is missing')
  return tool
}

function setup() {
  const db = openMemoryDb()
  const thread = createThread(db, { notebookId: 'default' })
  return { db, thread }
}

describe('explorer store', () => {
  it('joins a report to the newest unreported row with that html', () => {
    const { db, thread } = setup()
    const first = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'A',
      caption: 'c',
      html: HTML,
      model: null,
    })
    const sha = htmlSha256(HTML)
    expect(recordReport(db, thread.id, sha, boundReport({ status: 'ok', errors: [] }))).toBe(true)
    expect(readReport(db, first)?.status).toBe('ok')
    // Already reported, and no other row: nothing to join.
    expect(recordReport(db, thread.id, sha, boundReport({ status: 'ok', errors: [] }))).toBe(false)
    expect(recordReport(db, 'other-thread', sha, boundReport({ status: 'ok', errors: [] }))).toBe(
      false,
    )
  })

  it('bounds the errors it stores', () => {
    const errors = Array.from({ length: 50 }, (_, i) => ({
      kind: 'error',
      message: 'x'.repeat(900) + i,
    }))
    const report = boundReport({ status: 'errors', errors })
    expect(report.errors).toHaveLength(20)
    expect(report.errors[0]?.message).toHaveLength(500)
  })

  it('stops waiting when no report comes', async () => {
    const { db, thread } = setup()
    const id = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'A',
      caption: 'c',
      html: HTML,
      model: null,
    })
    expect(await waitForReport(db, id, { timeoutMs: 30, intervalMs: 5 })).toBeNull()
  })
})

describe('render_explorer', () => {
  it('stores the explorer and returns at once when no browser watches', async () => {
    const { db, thread } = setup()
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: 'm' })
    const out = await renderExplorer().run(ctx, { title: 'Seek', caption: 'Drag.', html: HTML })
    const id = /\(id ([0-9a-f-]{36})\)/.exec(out)?.[1] ?? ''
    expect(out).toBe(`Rendered "Seek" (id ${id}).`)
    expect(getExplorer(db, id)).toMatchObject({ title: 'Seek', caption: 'Drag.', html: HTML })
  })

  it('waits for the report and returns its errors as a tool error', async () => {
    const { db, thread } = setup()
    const ctx = {
      ...createToolContext(db, 'default', { threadId: thread.id, model: null, viewer: 'web' }),
      explorerWait: { timeoutMs: 2000, intervalMs: 5 },
    }
    const running = renderExplorer().run(ctx, { title: 'Seek', caption: 'Drag.', html: HTML })
    setTimeout(() => {
      recordReport(
        db,
        thread.id,
        htmlSha256(HTML),
        boundReport({
          status: 'errors',
          errors: [{ kind: 'error', message: 'TypeError: x is not a function', line: 12 }],
        }),
      )
    }, 20)
    await expect(running).rejects.toThrow(
      /rendered with errors[\s\S]*\[line 12 in your HTML\] TypeError: x is not a function/,
    )
  })

  it('says when nothing visible was drawn, and when no viewer confirmed it', async () => {
    const { db, thread } = setup()
    const ctx = {
      ...createToolContext(db, 'default', { threadId: thread.id, model: null, viewer: 'web' }),
      explorerWait: { timeoutMs: 40, intervalMs: 5 },
    }
    const silent = await renderExplorer().run(ctx, { title: 'S', caption: 'c', html: '<p>1</p>' })
    expect(silent).toMatch(/no viewer confirmed it/)

    const longer = { ...ctx, explorerWait: { timeoutMs: 2000, intervalMs: 5 } }
    const running = renderExplorer().run(longer, { title: 'E', caption: 'c', html: '<p>2</p>' })
    setTimeout(() => {
      recordReport(
        db,
        thread.id,
        htmlSha256('<p>2</p>'),
        boundReport({ status: 'empty', errors: [] }),
      )
    }, 20)
    await expect(running).rejects.toThrow(/nothing visible was drawn/)
  })

  it('refuses html over 64 KB', async () => {
    const { db, thread } = setup()
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: null })
    await expect(async () =>
      renderExplorer().run(ctx, { title: 'Big', caption: 'c', html: 'x'.repeat(64 * 1024 + 1) }),
    ).rejects.toThrow()
  })
})

class ExplorerProvider implements ChatProvider {
  readonly id = 'fake'
  readonly label = 'Fake'
  readonly onTurn: (input: { mcpEnv?: Record<string, string> }) => AsyncIterable<ChatEvent>
  constructor(onTurn: (input: { mcpEnv?: Record<string, string> }) => AsyncIterable<ChatEvent>) {
    this.onTurn = onTurn
  }
  async listModels() {
    return [{ id: 'default', label: 'Default' }]
  }
  async detect(): Promise<Detection> {
    return { available: true, detail: 'ready' }
  }
  turn(input: { mcpEnv?: Record<string, string> }): AsyncIterable<ChatEvent> {
    return this.onTurn(input)
  }
}

describe('explorer routes', () => {
  it('joins the browser report to the running turn’s tool call', async () => {
    const { db, thread } = setup()
    let viewerEnv: string | undefined
    const provider = new ExplorerProvider(async function* (input) {
      viewerEnv = input.mcpEnv?.CORVUS_VIEWER
      yield {
        type: 'tool_call',
        id: 'toolu_1',
        name: 'render_explorer',
        input: { title: 'Seek', caption: 'Drag.', html: HTML },
      }
      // What corvus mcp does: insert the row, then wait for the report.
      const id = insertExplorer(db, {
        notebookId: 'default',
        threadId: thread.id,
        title: 'Seek',
        caption: 'Drag.',
        html: HTML,
        model: null,
      })
      const report = await waitForReport(db, id, { timeoutMs: 3000, intervalMs: 10 })
      yield { type: 'tool_result', id: 'toolu_1', output: report?.status ?? 'none', isError: false }
      yield { type: 'done', status: 'completed' }
    })
    const app = createApp({
      db,
      providers: [provider],
      watchers: new Map(),
      startWatcher: async () => {},
    })

    const turn = await app.request(`${BASE}/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'show me seek time' }),
    })
    expect(turn.status).toBe(200)

    const unknown = await app.request(`${BASE}/api/threads/${thread.id}/explorer-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolCallId: 'nope', status: 'ok', errors: [] }),
    })
    expect(unknown.status).toBe(404)

    const report = await app.request(`${BASE}/api/threads/${thread.id}/explorer-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toolCallId: 'toolu_1',
        status: 'errors',
        errors: [{ kind: 'csp', message: 'Blocked https://cdn.example/chart.js' }],
      }),
    })
    expect(report.status).toBe(200)
    await turn.text()

    expect(viewerEnv).toBe('web')
    const [, assistant] = getMessages(db, thread.id)
    expect(assistant?.events).toContainEqual({
      type: 'tool_result',
      id: 'toolu_1',
      output: 'errors',
      isError: false,
    })

    // The turn is over: reports are no longer accepted.
    const late = await app.request(`${BASE}/api/threads/${thread.id}/explorer-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolCallId: 'toolu_1', status: 'ok', errors: [] }),
    })
    expect(late.status).toBe(409)
  })

  it('serves an explorer and saves its state', async () => {
    const { db, thread } = setup()
    const id = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'Seek',
      caption: 'Drag.',
      html: HTML,
      model: null,
    })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })

    const put = await app.request(`${BASE}/api/explorers/${id}/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: { size: 64 } }),
    })
    expect(put.status).toBe(200)
    const got = await app.request(`${BASE}/api/explorers/${id}`)
    const dto = (await got.json()) as ExplorerDto
    expect(dto).toMatchObject({ id, title: 'Seek', html: HTML, state: { size: 64 }, report: null })

    const big = await app.request(`${BASE}/api/explorers/${id}/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'x'.repeat(17 * 1024) }),
    })
    expect(big.status).toBe(413)
    expect((await app.request(`${BASE}/api/explorers/missing`)).status).toBe(404)
  })

  // The boundary ADR-0015 rests on: an explorer runs in an opaque-origin frame, so anything
  // it sends carries Origin: null. Writes from it are refused; only the kit is CORS-readable.
  it('refuses writes from an explorer frame and opens CORS on the kit only', async () => {
    const { db, thread } = setup()
    const id = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'Seek',
      caption: 'Drag.',
      html: HTML,
      model: null,
    })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const frame = { Origin: 'null', 'Content-Type': 'application/json' }

    const put = await app.request(`${BASE}/api/explorers/${id}/state`, {
      method: 'PUT',
      headers: frame,
      body: JSON.stringify({ state: { evil: true } }),
    })
    expect(put.status).toBe(403)
    const report = await app.request(`${BASE}/api/threads/${thread.id}/explorer-reports`, {
      method: 'POST',
      headers: frame,
      body: JSON.stringify({ toolCallId: 'x', status: 'ok', errors: [] }),
    })
    expect(report.status).toBe(403)
    const turn = await app.request(`${BASE}/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: frame,
      body: JSON.stringify({ text: 'hi' }),
    })
    expect(turn.status).toBe(403)
    expect(getExplorer(db, id)?.state).toBeNull()

    const api = await app.request(`${BASE}/api/explorers/${id}`, { headers: { Origin: 'null' } })
    expect(api.headers.get('access-control-allow-origin')).toBeNull()
    const kit = await app.request(`${BASE}/kit/v1/three.js`, { headers: { Origin: 'null' } })
    expect(kit.headers.get('access-control-allow-origin')).toBe('*')
  })
})
