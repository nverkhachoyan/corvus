import type { NotebookDto, ProviderDto, SettingsDto, StatusDto, ThreadDto } from '@corvus/shared'
import {
  choiceLabel,
  clampChoice,
  type ModelChoice,
  resolveModelChoice,
} from '@corvus/shared/models'
import { describe, expect, it } from 'vitest'
import { createApp } from './http/app.ts'
import { createNotebook } from './notebooks.ts'
import type { ChatEvent, ChatProvider, Detection } from './providers/types.ts'
import {
  getGlobalDefault,
  getNotebookDefault,
  resolveNotebookDefault,
  setGlobalDefault,
  setNotebookDefault,
} from './settings.ts'
import { openMemoryDb } from './store/index.ts'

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
const grokMissing: ProviderDto = {
  id: 'grok',
  label: 'Grok CLI',
  available: false,
  detail: 'not installed',
  models: [],
}

function choice(provider: string, model = 'default', effort = 'default'): ModelChoice {
  return { provider, model, effort, fastMode: false }
}

describe('resolveModelChoice', () => {
  const providers = [grokMissing, claude, gemini]

  it('takes the first level that is set and installed', () => {
    const resolved = resolveModelChoice(
      [
        { level: 'chat', choice: choice('gemini', 'gemini-2.5-pro') },
        { level: 'global', choice: choice('claude-code') },
      ],
      providers,
    )
    expect(resolved).toEqual({
      choice: choice('gemini', 'gemini-2.5-pro'),
      level: 'chat',
      skipped: [],
    })
  })

  it('passes over a provider that is not installed and says so', () => {
    const resolved = resolveModelChoice(
      [null, { level: 'global', choice: choice('grok', 'grok-4.7') }],
      providers,
    )
    expect(resolved?.level).toBe('first')
    expect(resolved?.choice).toEqual(choice('claude-code'))
    expect(resolved?.skipped).toEqual([{ level: 'global', choice: choice('grok', 'grok-4.7') }])
  })

  it('is null with nothing installed', () => {
    expect(resolveModelChoice([], [grokMissing])).toBeNull()
  })

  it('clamps a model, effort or fast mode the provider no longer offers', () => {
    expect(
      clampChoice({ ...choice('claude-code', 'gone', 'max'), fastMode: true }, claude),
    ).toEqual({ ...choice('claude-code'), fastMode: true })
    expect(
      clampChoice({ ...choice('claude-code', 'sonnet', 'high'), fastMode: true }, claude),
    ).toEqual(choice('claude-code', 'sonnet'))
    expect(clampChoice(choice('claude-code', 'default', 'high'), claude).effort).toBe('high')
  })

  it('labels a choice by provider and short model name', () => {
    expect(choiceLabel(choice('claude-code'), providers)).toBe('Claude Code · Opus 5.5')
    expect(choiceLabel(choice('gemini'), providers)).toBe('Antigravity')
    expect(choiceLabel(choice('gemini', 'gemini-2.5-pro'), providers)).toBe(
      'Antigravity · Gemini 2.5 Pro',
    )
  })
})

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
})

function fakeProvider(id: string): ChatProvider {
  return {
    id,
    label: id,
    async detect(): Promise<Detection> {
      return { available: true, detail: 'ready' }
    },
    async listModels() {
      return [
        { id: 'default', label: 'Default' },
        { id: 'big', label: 'Big', efforts: ['high'] },
      ]
    },
    async *turn(): AsyncIterable<ChatEvent> {
      yield { type: 'done', status: 'completed' }
    },
  }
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

  it('turns Show thinking off and on without touching the default model (M25)', async () => {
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
