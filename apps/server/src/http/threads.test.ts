import { createFakeProvider } from '@corvus/provider-testing/fake'
import type { ThreadDetailDto, ThreadDto } from '@corvus/shared/chat'
import type { ApiError } from '@corvus/shared/common'
import type { NotebookDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import { describe, expect, it } from 'vitest'
import { addMessage, createThread, getMessages, getThread } from '../chat/threads.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { createTestApp, fakeChatProvider, parseSSEEvents } from './app.fixtures.ts'

describe('HTTP threads and SSE turn routes', () => {
  it('handles threads CRUD and updates updatedAt correctly', async () => {
    const provider = fakeChatProvider()
    const { db, app } = createTestApp({ providers: [provider] })

    const createRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet' }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as ThreadDto
    expect(created.id).toBeDefined()
    expect(created.provider).toBe('fake-provider')
    expect(created.model).toBe('sonnet')
    expect(created.updatedAt).toBe(created.createdAt)

    const msg = addMessage(db, created.id, { role: 'user', content: 'hello from user' })

    const detailRes = await app.request(`/api/threads/${created.id}`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as ThreadDetailDto
    expect(detail.thread.id).toBe(created.id)
    expect(detail.thread.model).toBe('sonnet')
    expect(detail.thread.updatedAt).toBe(msg.createdAt)
    expect(detail.messages).toHaveLength(1)
    expect(detail.messages[0]?.content).toBe('hello from user')
    expect(detail.messages[0]?.model).toBeNull()

    const listRes = await app.request('/api/notebooks/default/threads')
    expect(listRes.status).toBe(200)
    const threads = (await listRes.json()) as ThreadDto[]
    expect(threads).toHaveLength(1)
    expect(threads[0]?.model).toBe('sonnet')
    expect(threads[0]?.updatedAt).toBe(msg.createdAt)

    const delRes = await app.request(`/api/threads/${created.id}`, { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    expect(getMessages(db, created.id)).toHaveLength(0)

    const missingRes = await app.request(`/api/threads/${created.id}`)
    expect(missingRes.status).toBe(404)

    db.close()
  })

  it('orders chats and notebooks by their latest message, counting only their own', async () => {
    const { db, app } = createTestApp()
    createNotebook(db, { name: 'Other', id: 'other' })
    const chat = (notebookId: string, createdAt: string, messages: string[]) => {
      const { id } = createThread(db, { notebookId })
      db.prepare('UPDATE threads SET created_at = ? WHERE id = ?').run(createdAt, id)
      for (const at of messages) {
        db.prepare(
          "INSERT INTO messages (thread_id, role, content, created_at) VALUES (?, 'user', 'hi', ?)",
        ).run(id, at)
      }
      return id
    }
    const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`
    const early = chat('default', at(1), [at(2), at(5)])
    const empty = chat('default', at(6), [])
    const latest = chat('default', at(0), [at(3), at(7)])
    chat('other', at(1), [at(9)])

    const list = async (query = '') =>
      (
        (await (await app.request(`/api/notebooks/default/threads${query}`)).json()) as ThreadDto[]
      ).map((t) => [t.id, t.updatedAt])
    expect(await list()).toEqual([
      [latest, at(7)],
      [empty, at(6)],
      [early, at(5)],
    ])
    expect(await list('?limit=2')).toEqual([
      [latest, at(7)],
      [empty, at(6)],
    ])

    const notebooks = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(notebooks.map((n) => [n.id, n.updatedAt])).toEqual([
      ['other', at(9)],
      ['default', at(7)],
    ])
    db.close()
  })

  it('validates and persists model on thread creation', async () => {
    const provider = fakeChatProvider()
    const { db, app } = createTestApp({ providers: [provider] })

    const badRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'invalid-model' }),
    })
    expect(badRes.status).toBe(400)

    const defaultRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'fake-provider',
        model: 'default',
        effort: 'high',
        fastMode: true,
      }),
    })
    expect(defaultRes.status).toBe(201)
    const defaultDto = (await defaultRes.json()) as ThreadDto
    expect(defaultDto.model).toBeNull()
    expect(defaultDto.effort).toBe('high')
    expect(defaultDto.fastMode).toBe(true)

    const badEffortRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet', effort: 'max' }),
    })
    expect(badEffortRes.status).toBe(400)
    const badEffortBody = (await badEffortRes.json()) as ApiError
    expect(badEffortBody.error).toContain("Invalid effort 'max' for model 'sonnet'")

    const badFastRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'sonnet', fastMode: true }),
    })
    expect(badFastRes.status).toBe(400)
    const badFastBody = (await badFastRes.json()) as ApiError
    expect(badFastBody.error).toContain("Model 'sonnet' does not support fast mode")

    provider.fastModeBlockedReason = 'Fast mode needs a first-party Anthropic account'
    const blockedFastRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'default', fastMode: true }),
    })
    expect(blockedFastRes.status).toBe(400)
    const blockedFastBody = (await blockedFastRes.json()) as ApiError
    expect(blockedFastBody.error).toContain(
      'Fast mode is unavailable: Fast mode needs a first-party Anthropic account',
    )
    provider.fastModeBlockedReason = null

    db.close()
  })

  it('validates and persists effort and fastMode on turn request', async () => {
    const provider = fakeChatProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Hi' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Hi 2' }
      yield { type: 'done', status: 'completed' }
    })

    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })

    const badEffortTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet', effort: 'max' }),
    })
    expect(badEffortTurn.status).toBe(400)

    const badFastTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet', fastMode: true }),
    })
    expect(badFastTurn.status).toBe(400)

    const turn1 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', effort: 'high', fastMode: true }),
    })
    expect(turn1.status).toBe(200)
    await turn1.text()
    const updatedThread = getThread(db, thread.id)
    expect(updatedThread?.effort).toBe('high')
    expect(updatedThread?.fastMode).toBe(true)
    expect(provider.calls[0]?.effort).toBe('high')
    expect(provider.calls[0]?.fastMode).toBe(true)

    const turn2 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello again', effort: 'default', fastMode: false }),
    })
    expect(turn2.status).toBe(200)
    await turn2.text()
    const clearedThread = getThread(db, thread.id)
    expect(clearedThread?.effort).toBeNull()
    expect(clearedThread?.fastMode).toBe(false)
    expect(provider.calls[1]?.effort).toBeUndefined()
    expect(provider.calls[1]?.fastMode).toBe(false)

    db.close()
  })

  it('validates and persists model on turn request', async () => {
    const provider = fakeChatProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'model', model: 'claude-sonnet-4-4' }
      yield { type: 'text', text: 'Hi' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Hi again' }
      yield { type: 'done', status: 'completed' }
    })

    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })

    const badTurn = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'nonexistent-model' }),
    })
    expect(badTurn.status).toBe(400)

    const turn1 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', model: 'sonnet' }),
    })
    expect(turn1.status).toBe(200)
    await turn1.text()
    expect(getThread(db, thread.id)?.model).toBe('sonnet')
    expect(provider.calls[0]?.model).toBe('sonnet')

    const turn2 = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello again', model: 'default' }),
    })
    expect(turn2.status).toBe(200)
    await turn2.text()
    expect(getThread(db, thread.id)?.model).toBeNull()

    db.close()
  })

  it('streams a turn: user_message → event(s) → assistant_message in order', async () => {
    const provider = fakeChatProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Hello ' }
      yield {
        type: 'tool_call',
        id: 'tc1',
        name: 'search',
        input: { query: 'test' },
      }
      yield {
        type: 'tool_result',
        id: 'tc1',
        output: 'found',
        isError: false,
      }
      yield { type: 'text', text: 'learner!' }
      yield { type: 'done', status: 'completed' }
    })

    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })

    const res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Greet me' }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')

    const rawSSE = await res.text()
    const sseEvents = parseSSEEvents(rawSSE)

    expect(sseEvents.length).toBeGreaterThan(3)

    expect(sseEvents[0]?.type).toBe('user_message')
    if (sseEvents[0]?.type === 'user_message') {
      expect(sseEvents[0].message.role).toBe('user')
      expect(sseEvents[0].message.content).toBe('Greet me')
    }

    const middleEvents = sseEvents.slice(1, -1)
    expect(middleEvents.every((e) => e.type === 'event')).toBe(true)

    const lastEvent = sseEvents[sseEvents.length - 1]
    expect(lastEvent?.type).toBe('assistant_message')
    if (lastEvent?.type === 'assistant_message') {
      expect(lastEvent.message.role).toBe('assistant')
      expect(lastEvent.message.content).toBe('Hello learner!')
      expect(lastEvent.message.events).toEqual([
        {
          type: 'tool_call',
          id: 'tc1',
          name: 'search',
          input: { query: 'test' },
          at: 6,
          startedAt: expect.any(Number),
        },
        {
          type: 'tool_result',
          id: 'tc1',
          output: 'found',
          isError: false,
          durationMs: expect.any(Number),
        },
        { type: 'done', status: 'completed' },
      ])
    }

    db.close()
  })

  it('rejects concurrent turn on the same thread with 409', async () => {
    const provider = fakeChatProvider()

    let releaseTurn: () => void = () => {}
    const turnBlock = new Promise<void>((resolve) => {
      releaseTurn = resolve
    })

    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Starting turn...' }
      await turnBlock
      yield { type: 'done', status: 'completed' }
    })

    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })

    const firstTurnPromise = app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Turn 1' }),
    })

    await new Promise((r) => setTimeout(r, 10))

    const secondTurnRes = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Turn 2' }),
    })

    expect(secondTurnRes.status).toBe(409)
    const err: unknown = await secondTurnRes.json()
    expect(err).toHaveProperty('error')

    releaseTurn()
    const firstRes = await firstTurnPromise
    await firstRes.text()

    db.close()
  })

  it('on provider failure keeps partial assistant text and streams done failed event', async () => {
    const provider = fakeChatProvider()
    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'Partial text before crashing' }
      yield { type: 'done', status: 'failed', error: 'Provider blew up' }
    })

    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default', provider: 'fake-provider' })

    const res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Will fail' }),
    })

    expect(res.status).toBe(200)
    const rawSSE = await res.text()
    const sseEvents = parseSSEEvents(rawSSE)

    const doneEvent = sseEvents.find(
      (e) => e.type === 'event' && e.event.type === 'done' && e.event.status === 'failed',
    )
    expect(doneEvent).toBeDefined()

    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    expect(messages[1]?.role).toBe('assistant')
    expect(messages[1]?.content).toBe('Partial text before crashing')

    db.close()
  })

  it('keeps a turn running when the client disconnects, replays it on reattach, and cancels on request', async () => {
    const provider = fakeChatProvider()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    provider.scriptedTurns.push(async function* (input) {
      yield { type: 'text', text: 'first ' }
      await gate
      yield { type: 'text', text: 'second' }
      yield { type: 'done', status: input.signal?.aborted ? 'interrupted' : 'completed' }
    })
    provider.scriptedTurns.push(async function* (input) {
      yield { type: 'text', text: 'partial' }
      await new Promise<void>((resolve) => input.signal?.addEventListener('abort', () => resolve()))
      yield { type: 'done', status: 'interrupted' }
    })
    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default' })
    const turn = (text: string) =>
      app.request(`/api/threads/${thread.id}/turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })

    const res = await turn('hello')
    const reader = res.body?.getReader()
    if (!reader) throw new Error('no body')
    const decoder = new TextDecoder()
    let seen = ''
    while (!seen.includes('first ')) {
      const { value } = await reader.read()
      seen += decoder.decode(value)
    }
    await reader.cancel()

    const detail = async () =>
      (await (await app.request(`/api/threads/${thread.id}`)).json()) as ThreadDetailDto
    expect((await detail()).thread.running).toBe(true)
    expect(provider.calls[0]?.signal?.aborted).toBe(false)

    const attach = app.request(`/api/threads/${thread.id}/turn`)
    release()
    const replay = parseSSEEvents(await (await attach).text())
    expect(replay[0]?.type).toBe('user_message')
    const texts = replay.flatMap((e) =>
      e.type === 'event' && e.event.type === 'text' ? [e.event.text] : [],
    )
    expect(texts).toEqual(['first ', 'second'])
    expect(replay.at(-1)?.type).toBe('assistant_message')
    expect((await detail()).thread.running).toBe(false)
    expect(getMessages(db, thread.id).map((m) => m.content)).toEqual(['hello', 'first second'])
    expect((await app.request(`/api/threads/${thread.id}/turn`)).status).toBe(404)

    const second = turn('again')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const cancel = await app.request(`/api/threads/${thread.id}/cancel`, { method: 'POST' })
    expect(await cancel.json()).toEqual({ cancelled: true })
    const events = parseSSEEvents(await (await second).text())
    expect(
      events.some(
        (e) => e.type === 'event' && e.event.type === 'done' && e.event.status === 'interrupted',
      ),
    ).toBe(true)
    expect(provider.calls[1]?.signal?.aborted).toBe(true)
    db.close()
  })

  it('stops a running turn before deleting its chat', async () => {
    const provider = fakeChatProvider()
    provider.scriptedTurns.push(async function* (input) {
      yield { type: 'text', text: 'partial' }
      await new Promise<void>((resolve) => input.signal?.addEventListener('abort', () => resolve()))
      yield { type: 'done', status: 'interrupted' }
    })
    const { db, app } = createTestApp({ providers: [provider] })
    const thread = createThread(db, { notebookId: 'default' })
    const res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello' }),
    })
    const stream = res.text()
    while (!provider.calls[0]) await new Promise((resolve) => setTimeout(resolve, 5))

    const del = await app.request(`/api/threads/${thread.id}`, { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect(provider.calls[0]?.signal?.aborted).toBe(true)
    const events = parseSSEEvents(await stream)
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    expect(getThread(db, thread.id)).toBeNull()
    expect(getMessages(db, thread.id)).toEqual([])
    db.close()
  })

  it('renames a thread via PATCH /api/threads/:id and validates title', async () => {
    const { db, app } = createTestApp({ providers: [fakeChatProvider()] })

    const thread = createThread(db, { notebookId: 'default', title: 'Original title' })
    const res = await app.request(`/api/threads/${thread.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  Renamed study session  ' }),
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as ThreadDto
    expect(updated.title).toBe('Renamed study session')
    expect(getThread(db, thread.id)?.title).toBe('Renamed study session')

    const bad = await app.request(`/api/threads/${thread.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    })
    expect(bad.status).toBe(400)

    const missing = await app.request('/api/threads/nonexistent', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Valid' }),
    })
    expect(missing.status).toBe(404)
    db.close()
  })

  it('skips probing models/fastMode for unavailable providers and handles multi-provider switching', async () => {
    let unavailableProbeCalls = 0
    let unavailableFastModeCalls = 0
    const unavailableProvider = createFakeProvider({
      id: 'codex',
      label: 'Codex',
      detect: { available: false, detail: "Codex CLI ('codex') not found in PATH" },
      models: (opts) => {
        if (opts?.probe !== false) unavailableProbeCalls += 1
        return [{ id: 'default', label: 'Default' }]
      },
      fastModeUnavailable: () => {
        unavailableFastModeCalls += 1
        return null
      },
      turn: () => [{ type: 'done', status: 'failed', error: 'unavailable' }],
    })

    const providerA = fakeChatProvider()
    providerA.scriptedTurns.push(async function* () {
      yield { type: 'session', sessionId: 'sess-from-a' }
      yield { type: 'model', model: 'sonnet-5' }
      yield { type: 'text', text: 'Answer from A' }
      yield { type: 'done', status: 'completed' }
    })

    const providerB = createFakeProvider({
      id: 'grok',
      label: 'Grok CLI',
      detect: { available: true, detail: 'grok 1.0.92' },
      models: [
        { id: 'default', label: 'Default', efforts: ['low', 'high'] },
        { id: 'grok-4.7', label: 'Grok 4.7', efforts: ['low', 'high'] },
      ],
      turn: () => [
        { type: 'session', sessionId: 'sess-from-grok' },
        { type: 'model', model: 'grok-4.7' },
        { type: 'text', text: 'Answer from Grok' },
        { type: 'done', status: 'completed' },
      ],
    })

    const { db, app } = createTestApp({
      providers: [providerA, unavailableProvider, providerB],
    })

    const providersRes = await app.request('/api/providers')
    expect(providersRes.status).toBe(200)
    const providersList = (await providersRes.json()) as ProviderDto[]
    expect(providersList.map((p) => ({ id: p.id, available: p.available }))).toEqual([
      { id: 'fake-provider', available: true },
      { id: 'codex', available: false },
      { id: 'grok', available: true },
    ])
    expect(unavailableProbeCalls).toBe(0)
    expect(unavailableFastModeCalls).toBe(0)

    const unknownRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'nonexistent' }),
    })
    expect(unknownRes.status).toBe(400)

    const createRes = await app.request('/api/notebooks/default/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'fake-provider', model: 'default', fastMode: true }),
    })
    expect(createRes.status).toBe(201)
    const thread = (await createRes.json()) as ThreadDto

    const turn1Res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'First question' }),
    })
    expect(turn1Res.status).toBe(200)
    await turn1Res.text()
    expect(getThread(db, thread.id)?.providerSession).toBe('sess-from-a')

    const badModelSwitch = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Switch', provider: 'grok', model: 'sonnet' }),
    })
    expect(badModelSwitch.status).toBe(400)

    const turn2Res = await app.request(`/api/threads/${thread.id}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Second question', provider: 'grok', model: 'grok-4.7' }),
    })
    expect(turn2Res.status).toBe(200)
    const turn2Events = parseSSEEvents(await turn2Res.text())
    expect(turn2Events.some((e) => e.type === 'assistant_message')).toBe(true)

    expect(providerB.calls).toHaveLength(1)
    expect(providerB.calls[0]?.resume).toBeUndefined()
    expect(providerB.calls[0]?.history).toEqual([
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'Answer from A' },
    ])
    const updatedThread = getThread(db, thread.id)
    expect(updatedThread?.provider).toBe('grok')
    expect(updatedThread?.providerSession).toBe('sess-from-grok')
    expect(updatedThread?.model).toBe('grok-4.7')
    expect(updatedThread?.fastMode).toBe(false)

    db.close()
  })
})
