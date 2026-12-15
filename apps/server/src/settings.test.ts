import { createFakeProvider } from '@corvus/provider-testing/fake'
import type { ThreadDto } from '@corvus/shared/chat'
import type { ModelChoice } from '@corvus/shared/models'
import type { NotebookDto, StatusDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto } from '@corvus/shared/settings'
import { describe, expect, it } from 'vitest'
import { createApp } from './http/app.ts'
import { createNotebook } from './notebooks/notebooks.ts'
import {
  getBackgroundModel,
  getGlobalDefault,
  getNotebookDefault,
  resolveBackgroundModel,
  resolveNotebookDefault,
  setBackgroundModel,
  setGlobalDefault,
  setNotebookDefault,
} from './settings.ts'
import { openMemoryDb } from './store/db.ts'

const claude: ProviderDto = {
  id: 'claude-code',
  label: 'Claude Code',
  available: true,
  detail: '',
  models: [
    { id: 'default', label: 'Default · Opus 5.5', efforts: ['low', 'high'], fastMode: true },
    { id: 'sonnet', label: 'Sonnet 5.5', efforts: ['low'] },
  ],
}
const gemini: ProviderDto = {
  id: 'gemini',
  label: 'Antigravity',
  available: true,
  detail: '',
  models: [
    { id: 'default', label: 'Default' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
}
function choice(provider: string, model = 'default', effort = 'default'): ModelChoice {
  return { provider, model, effort, fastMode: false }
}

describe('stored defaults', () => {
  it('keeps a global default and a notebook override, and resolves notebook → global', () => {
    const db = openMemoryDb()
    createNotebook(db, { name: 'Kafka', id: 'kafka' })
    expect(getGlobalDefault(db)).toBeNull()
    expect(resolveNotebookDefault(db, 'kafka', [claude, gemini])?.level).toBe('first')

    setGlobalDefault(db, choice('gemini'))
    setGlobalDefault(db, choice('gemini', 'gemini-2.5-pro'))
    expect(getGlobalDefault(db)).toEqual(choice('gemini', 'gemini-2.5-pro'))

    expect(setNotebookDefault(db, 'kafka', choice('claude-code', 'sonnet'))).toBe(true)
    expect(setNotebookDefault(db, 'nope', choice('claude-code'))).toBe(false)
    expect(resolveNotebookDefault(db, 'kafka', [claude, gemini])).toMatchObject({
      level: 'notebook',
      choice: choice('claude-code', 'sonnet'),
    })
    expect(resolveNotebookDefault(db, 'default', [claude, gemini])?.level).toBe('global')

    setNotebookDefault(db, 'kafka', null)
    expect(getNotebookDefault(db, 'kafka')).toBeNull()
    setGlobalDefault(db, null)
    expect(getGlobalDefault(db)).toBeNull()
    db.close()
  })

  it('runs background work on its own model, else the notebook default, else the global one', () => {
    const db = openMemoryDb()
    createNotebook(db, { name: 'Kafka', id: 'kafka' })
    setGlobalDefault(db, choice('gemini'))
    setNotebookDefault(db, 'kafka', choice('claude-code', 'sonnet'))
    expect(resolveBackgroundModel(db, 'default', [claude, gemini])).toMatchObject({
      level: 'global',
      choice: choice('gemini'),
    })
    expect(resolveBackgroundModel(db, 'kafka', [claude, gemini])?.level).toBe('notebook')

    setBackgroundModel(db, choice('claude-code', 'sonnet', 'low'))
    expect(getBackgroundModel(db)).toEqual(choice('claude-code', 'sonnet', 'low'))
    expect(resolveBackgroundModel(db, 'default', [claude, gemini])).toMatchObject({
      level: 'background',
      choice: choice('claude-code', 'sonnet', 'low'),
    })
    expect(resolveNotebookDefault(db, 'default', [claude, gemini])?.level).toBe('global')

    const missing = resolveBackgroundModel(db, 'kafka', [gemini])
    expect(missing?.level).toBe('global')
    expect(missing?.skipped.map((s) => s.level)).toEqual(['background', 'notebook'])

    setBackgroundModel(db, null)
    expect(getBackgroundModel(db)).toBeNull()
    db.close()
  })
})

function fakeProvider(id: string) {
  return createFakeProvider({
    id,
    label: id,
    models: [
      { id: 'default', label: 'Default' },
      { id: 'big', label: 'Big', efforts: ['high'] },
    ],
  })
}

describe('settings over HTTP', () => {
  function setup() {
    const db = openMemoryDb()
    const app = createApp({
      db,
      providers: [fakeProvider('one'), fakeProvider('two')],
      watchers: new Map(),
      startWatcher: async () => {},
    })
    return { db, app }
  }

  async function json<T>(res: Response | Promise<Response>): Promise<T> {
    return (await (await res).json()) as T
  }

  it('reads and writes the global default, and status resolves it for the notebook', async () => {
    const { db, app } = setup()
    expect(await json<SettingsDto>(app.request('/api/settings'))).toMatchObject({
      defaultModel: null,
      resolved: { level: 'first', choice: { provider: 'one' } },
    })

    const put = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultModel: choice('two', 'big', 'high') }),
    })
    expect(put.status).toBe(200)
    const status = await json<StatusDto>(app.request('/api/notebooks/default/status'))
    expect(status.defaultModel).toEqual({
      choice: choice('two', 'big', 'high'),
      level: 'global',
      skipped: [],
    })

    const bad = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultModel: { provider: 'two' } }),
    })
    expect(bad.status).toBe(400)
    db.close()
  })

  it('turns Show thinking off and on without touching the default model', async () => {
    const { db, app } = setup()
    const put = (body: unknown) =>
      app.request('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await json<SettingsDto>(app.request('/api/settings'))).showThinking).toBe(true)
    await put({ defaultModel: choice('two', 'big', 'high') })
    const off = await json<SettingsDto>(put({ showThinking: false }))
    expect(off.showThinking).toBe(false)
    expect(off.defaultModel).toEqual(choice('two', 'big', 'high'))
    expect((await json<SettingsDto>(put({ showThinking: true }))).showThinking).toBe(true)
    expect((await put({})).status).toBe(400)
    db.close()
  })

  it('saves and clears the background model without touching the default model', async () => {
    const { db, app } = setup()
    const put = (body: unknown) =>
      app.request('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await json<SettingsDto>(app.request('/api/settings'))).backgroundModel).toBeNull()
    const set = await json<SettingsDto>(put({ backgroundModel: choice('two', 'big', 'high') }))
    expect(set.backgroundModel).toEqual(choice('two', 'big', 'high'))
    expect(set.defaultModel).toBeNull()
    expect((await put({ backgroundModel: { provider: 'two' } })).status).toBe(400)
    expect((await json<SettingsDto>(put({ backgroundModel: null }))).backgroundModel).toBeNull()
    db.close()
  })

  it("sets a notebook's default and starts its new chats on it", async () => {
    const { db, app } = setup()
    const patch = (body: unknown) =>
      app.request('/api/notebooks/default', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    const set = await json<NotebookDto>(patch({ defaultModel: choice('two', 'big') }))
    expect(set.defaultModel).toEqual(choice('two', 'big'))
    expect(set.name).toBe('My notebook')

    const thread = await json<ThreadDto>(
      app.request('/api/notebooks/default/threads', { method: 'POST', body: '{}' }),
    )
    expect(thread).toMatchObject({ provider: 'two', model: 'big', effort: null })

    const cleared = await json<NotebookDto>(patch({ defaultModel: null, name: 'Renamed' }))
    expect(cleared).toMatchObject({ defaultModel: null, name: 'Renamed' })
    expect((await patch({})).status).toBe(400)
    db.close()
  })
})
