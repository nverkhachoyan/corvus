import type { StudyLogEntryDto, UndoStudyLogResponse } from '@corvus/shared/study-log'
import { describe, expect, it } from 'vitest'
import { studyLogWorkspace } from '../study-log.fixtures.ts'
import { createApp } from './app.ts'

async function setup() {
  const { db } = await studyLogWorkspace()
  const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return { db, send }
}

describe('study log routes', () => {
  it('creates, filters, patches, undoes and deletes entries', async () => {
    const { send } = await setup()
    const create = await send('POST', '/api/notebooks/default/study-log', {
      kind: 'misconception',
      title: 'Thinks read() always fills the buffer',
      refs: ['bk:ch05/01-io.md#L2-4'],
    })
    expect(create.status).toBe(201)
    const entry = (await create.json()) as StudyLogEntryDto
    expect(entry).toMatchObject({ status: 'open', chapter: 'ch05', sourceId: 'bk' })

    await send('POST', '/api/notebooks/default/study-log', {
      kind: 'exercise',
      title: 'Ex 6.1',
      exercise: '6.1',
    })
    const filtered = await send(
      'GET',
      '/api/notebooks/default/study-log?kind=misconception&status=open&chapter=5&q=fills',
    )
    expect(((await filtered.json()) as StudyLogEntryDto[]).map((e) => e.id)).toEqual([entry.id])

    const patched = await send('PATCH', `/api/study-log/${entry.id}`, {
      status: 'resolved',
      note: 'Got it',
    })
    expect(((await patched.json()) as StudyLogEntryDto).status).toBe('resolved')

    const undone = await send('POST', `/api/study-log/${entry.id}/undo`)
    expect(((await undone.json()) as UndoStudyLogResponse).entry?.status).toBe('open')

    expect((await send('DELETE', `/api/study-log/${entry.id}`)).status).toBe(200)
    expect((await send('DELETE', `/api/study-log/${entry.id}`)).status).toBe(404)
    expect((await send('POST', `/api/study-log/${entry.id}/undo`)).status).toBe(404)
  })

  it('lets the learner add misconceptions without refs but enforces caps and statuses', async () => {
    const { send } = await setup()
    const bare = await send('POST', '/api/notebooks/default/study-log', {
      kind: 'misconception',
      title: 'Mixing up fork and exec',
    })
    expect(bare.status).toBe(201)
    const long = await send('POST', '/api/notebooks/default/study-log', {
      kind: 'insight',
      title: 'x'.repeat(121),
    })
    expect(long.status).toBe(400)
    expect(((await long.json()) as { error: string }).error).toMatch(/^title is 121 characters/)
    const wrong = await send('POST', '/api/notebooks/default/study-log', {
      kind: 'decision',
      title: 'Skip ch08',
      status: 'done',
    })
    expect(wrong.status).toBe(400)
    expect((await send('GET', '/api/notebooks/nope/study-log')).status).toBe(404)
  })
})
