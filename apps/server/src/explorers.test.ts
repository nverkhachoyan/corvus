import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExplorerDto } from '@corvus/shared'
import { KIT_VERSION } from '@corvus/shared/kit'
import { afterEach, describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from './agent/tools.ts'
import { createThread, getMessages } from './chat/threads.ts'
import {
  boundReport,
  checkExplorerHtml,
  getExplorer,
  htmlSha256,
  insertExplorer,
  readReport,
  recordReport,
  waitForReport,
} from './explorers.ts'
import { createApp } from './http/app.ts'
import type { ChatEvent, ChatProvider, Detection } from './providers/types.ts'
import { addSource } from './registry.ts'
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
      durationMs: expect.any(Number),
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

  // The boundary explorers rest on: an explorer runs in an opaque-origin frame, so anything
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

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A thread in a notebook with one folder source, `notes`, holding disks.md (4 lines). */
async function setupWithSource() {
  const { db, thread } = setup()
  const dir = await mkdtemp(join(tmpdir(), 'corvus-explorers-'))
  tempDirs.push(dir)
  await writeFile(
    join(dir, 'disks.md'),
    '# Disks\n\nSeek time is the arm moving.\nThen rotation.\n',
  )
  await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir })
  return { db, thread }
}

describe('static checks', () => {
  it('passes plain kit code', () => {
    const html = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>
<script type="module">
import * as d3 from 'd3'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import katex from 'katex'
const m = await import('@observablehq/plot')
</script>`
    expect(checkExplorerHtml(html)).toEqual([])
  })

  it('catches CDN scripts, outside imports and network URLs', () => {
    const html = `<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2">
<img src="https://example.com/disk.png">
<style>body { background: url(//example.com/bg.png) }</style>
<script type="module">import Chart from 'chart.js/auto'; import x from './local.js'</script>`
    const problems = checkExplorerHtml(html)
    expect(problems).toHaveLength(6)
    expect(problems.join('\n')).toMatch(
      /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js">/,
    )
    expect(problems.join('\n')).toMatch(/import "chart\.js\/auto" isn't in the kit/)
    expect(problems.join('\n')).toMatch(/import "\.\/local\.js" isn't in the kit/)
  })

  it('catches viewport units in CSS, attributes and scripts, but not look-alikes', () => {
    const html = `<style>.stage { height: 60vh; min-height: 50dvh }</style>
<div style="max-height:.5vmin"></div>
<script>canvas.style.height = '40vh'; const svh = 1; const a = b.vh; const id = 'x2vh3'</script>`
    const problems = checkExplorerHtml(html)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^60vh, 50dvh, \.5vmin: vh-style units don't work/)
    expect(checkExplorerHtml('<p>Use 2 vhs</p><style>p { width: 100vw }</style>')).toEqual([])
  })
})

describe('render_explorer rules', () => {
  it('refuses html that fails the static checks, before storing anything', async () => {
    const { db, thread } = setup()
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: null })
    await expect(
      renderExplorer().run(ctx, {
        title: 'Chart',
        caption: 'c',
        html: '<script src="https://cdn.example/chart.js"></script>',
      }),
    ).rejects.toThrow(/Not rendered: the html would fail[\s\S]*no network/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM explorers').get()).toEqual({ n: 0 })
  })

  it('checks cites and stores them normalized with provenance', async () => {
    const { db, thread } = await setupWithSource()
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: null })
    await expect(
      renderExplorer().run(ctx, {
        title: 'Seek',
        caption: 'c',
        html: HTML,
        cites: ['notes:disks.md#L3-40'],
      }),
    ).rejects.toThrow(/Not rendered: 1 citation could not be verified/)

    const out = await renderExplorer().run(ctx, {
      title: 'Seek',
      caption: 'c',
      html: HTML,
      cites: ['notes:disks.md#L3-4'],
    })
    const id = /\(id ([0-9a-f-]{36})\)/.exec(out)?.[1] ?? ''
    expect(getExplorer(db, id)).toMatchObject({
      cites: ['notes:disks.md#L3-4'],
      kitVersion: KIT_VERSION,
    })
    const row = db.prepare('SELECT provenance_json FROM explorers WHERE id = ?').get(id)
    expect(JSON.parse(String(row?.provenance_json))).toMatchObject([
      { sourceId: 'notes', path: 'disks.md' },
    ])
  })

  it('accepts replaces only for an explorer in the same chat', async () => {
    const { db, thread } = setup()
    const other = createThread(db, { notebookId: 'default' })
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: null })
    const elsewhere = insertExplorer(db, {
      notebookId: 'default',
      threadId: other.id,
      title: 'A',
      caption: 'c',
      html: HTML,
      model: null,
    })
    await expect(
      renderExplorer().run(ctx, { title: 'B', caption: 'c', html: HTML, replaces: elsewhere }),
    ).rejects.toThrow(/is not an explorer in this chat/)

    const first = /\(id ([0-9a-f-]{36})\)/.exec(
      await renderExplorer().run(ctx, { title: 'A', caption: 'c', html: HTML }),
    )?.[1]
    const out = await renderExplorer().run(ctx, {
      title: 'A2',
      caption: 'c',
      html: HTML,
      replaces: first,
    })
    const id = /\(id ([0-9a-f-]{36})\)/.exec(out)?.[1] ?? ''
    expect(getExplorer(db, id)?.replaces).toBe(first)
  })

  it('stops retrying after two failed renders in a turn', async () => {
    const { db, thread } = setup()
    const turnStartedAt = new Date().toISOString()
    const ctx = {
      ...createToolContext(db, 'default', {
        threadId: thread.id,
        model: null,
        viewer: 'web',
        turnStartedAt,
      }),
      explorerWait: { timeoutMs: 2000, intervalMs: 5 },
    }
    const failOnce = async (html: string) => {
      const running = renderExplorer().run(ctx, { title: 'T', caption: 'c', html })
      setTimeout(() => {
        recordReport(
          db,
          thread.id,
          htmlSha256(html),
          boundReport({ status: 'errors', errors: [{ kind: 'error', message: 'boom' }] }),
        )
      }, 20)
      return running.then(
        () => '',
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      )
    }
    expect(await failOnce('<p>1</p>')).toMatch(
      /attempt 1 of 2\). Fix them and call render_explorer again with the corrected html and replaces: "/,
    )
    expect(await failOnce('<p>2</p>')).toMatch(/attempt 2 of 2\). Not retrying/)
    await expect(
      renderExplorer().run(ctx, { title: 'T', caption: 'c', html: '<p>3</p>' }),
    ).rejects.toThrow(/Not retrying: 2 explorers already failed/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM explorers').get()).toEqual({ n: 2 })
  })
})
