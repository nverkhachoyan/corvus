import { describe, expect, it, vi } from 'vitest'
import { createThread } from '../chat/threads.ts'
import {
  boundReport,
  htmlSha256,
  insertExplorer,
  recordReport,
  saveExplorerState,
} from '../explorers.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'
import { explorerText } from './explorer-view.ts'
import { corvusTools, createToolContext } from './tools.ts'

const HTML = '<input type="range" id="angle"><output>45</output>'

function setup() {
  const db = openMemoryDb()
  const thread = createThread(db, { notebookId: 'default', title: 'Projectiles' })
  const id = insertExplorer(db, {
    notebookId: 'default',
    threadId: thread.id,
    title: 'Launch angle',
    caption: 'Drag past 45° and watch the range fall.',
    html: HTML,
    model: null,
  })
  return { db, thread, id }
}

describe('read_explorer', () => {
  it('shows the caption, render status and where the learner left the controls', () => {
    const { db, thread, id } = setup()
    recordReport(db, thread.id, htmlSha256(HTML), boundReport({ status: 'ok', errors: [] }))
    saveExplorerState(db, id, { angle: 60, v0: 20 })

    const text = explorerText(db, 'default', id, { threadId: thread.id })
    expect(text).toContain(`Explorer "Launch angle" (id ${id}), made `)
    expect(text).toContain('in this chat.')
    expect(text).toContain('Rendered cleanly in the browser.')
    expect(text).toContain('Caption: Drag past 45° and watch the range fall.')
    expect(text).toContain('Models: no cited passage (general knowledge).')
    expect(text).toContain(`saved them):\n{"angle":60,"v0":20}`)
    expect(text).toContain('Html: 1 KB, not shown')
    expect(text).not.toContain('<input')
  })

  it('names another chat, a newer version, missing state, and adds html on request', () => {
    const { db, thread, id } = setup()
    const newer = insertExplorer(db, {
      notebookId: 'default',
      threadId: thread.id,
      title: 'Launch angle v2',
      caption: 'c',
      html: HTML,
      model: null,
      replaces: id,
    })

    const text = explorerText(db, 'default', id, { includeHtml: true, threadId: 'other' })
    expect(text).toContain('in the chat "Projectiles"')
    expect(text).toContain('No browser has confirmed a render yet.')
    expect(text).toContain(`A newer version replaced it: ${newer}.`)
    expect(text).toContain("No saved state: the learner hasn't moved a control yet")
    expect(text.endsWith(`Html:\n${HTML}`)).toBe(true)
  })

  it("refuses an unknown id or another notebook's explorer", async () => {
    const { db, id } = setup()
    createNotebook(db, { name: 'Elsewhere', id: 'elsewhere' })
    expect(() => explorerText(db, 'elsewhere', id)).toThrow(
      `There is no explorer "${id}" in this notebook.`,
    )

    const tool = corvusTools.find((t) => t.name === 'read_explorer')
    if (!tool) throw new Error('read_explorer is not registered')
    expect(tool.readOnly).not.toBe(false)
    const ctx = createToolContext(db, 'default')
    await expect(tool.run(ctx, { id: crypto.randomUUID() })).rejects.toThrow('There is no explorer')
    expect(await tool.run(ctx, { id })).toContain('in the chat "Projectiles"')
  })

  it("dates the explorer on the learner's clock, not UTC", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let made: ReturnType<typeof setup>
    try {
      vi.setSystemTime(new Date('2026-12-15T04:00:00Z'))
      made = setup()
    } finally {
      vi.useRealTimers()
    }
    const { db, id } = made
    const tool = corvusTools.find((t) => t.name === 'read_explorer')
    if (!tool) throw new Error('read_explorer is not registered')
    const inZone = (timeZone: string) =>
      tool.run(createToolContext(db, 'default', { threadId: null, model: null, timeZone }), { id })

    expect(await inZone('America/Los_Angeles')).toContain('made 2026-12-14 in the chat')
    expect(await inZone('Asia/Tokyo')).toContain('made 2026-12-15 in the chat')
  })
})
