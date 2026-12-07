import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SourceDto, SourceEditDetailDto, SourceEditDto } from '@corvus/shared/sources'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createThread } from '../chat/threads.ts'
import { addSource, loadSource } from '../registry.ts'
import { applySourceEdit } from '../source-edits.ts'
import { openMemoryDb } from '../store/index.ts'
import { createApp } from './app.ts'

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-http-edits-')
  await writeFile(join(dir, 'notes.md'), '# Notes\n')
  await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir })
  const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return { db, dir, send }
}

describe('source edit routes', () => {
  it('lists a thread’s edits, shows the diff and undoes', async () => {
    const { db, dir, send } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    const { edit } = await applySourceEdit(db, {
      source: await loadSource(db, 'notes'),
      path: 'notes.md',
      change: { kind: 'replace', old: '# Notes', new: '# Notes\n\nMore.' },
      threadId: thread.id,
    })

    const list = (await (
      await send('GET', `/api/threads/${thread.id}/source-edits`)
    ).json()) as SourceEditDto[]
    expect(list).toMatchObject([
      { id: edit.id, path: 'notes.md', created: false, added: 2, removed: 0 },
    ])

    const detail = (await (
      await send('GET', `/api/source-edits/${edit.id}`)
    ).json()) as SourceEditDetailDto
    expect(detail.before).toBe('# Notes\n')

    const undone = await send('POST', `/api/source-edits/${edit.id}/undo`)
    expect(((await undone.json()) as SourceEditDto).undoneAt).not.toBeNull()
    expect(await readFile(join(dir, 'notes.md'), 'utf8')).toBe('# Notes\n')
    expect((await send('POST', `/api/source-edits/${edit.id}/undo`)).status).toBe(409)
    expect((await send('POST', '/api/source-edits/nope/undo')).status).toBe(404)
  })

  it('turns editing off and on', async () => {
    const { send } = await setup()
    const off = await send('PATCH', '/api/sources/notes', { editable: false })
    expect(((await off.json()) as SourceDto).editable).toBe(false)
    const on = await send('PATCH', '/api/sources/notes', { editable: true })
    expect(((await on.json()) as SourceDto).editable).toBe(true)
    expect((await send('PATCH', '/api/sources/notes', { editable: 'yes' })).status).toBe(400)
    expect((await send('PATCH', '/api/sources/nope', { editable: true })).status).toBe(404)
  })
})
