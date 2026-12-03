import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/index.ts'
import {
  addMessage,
  createThread,
  deleteThread,
  getMessages,
  getThread,
  listThreads,
  toMessage,
  toThread,
  updateThread,
} from './threads.ts'

describe('chat/threads', () => {
  it('creates and retrieves a thread with defaults', () => {
    const db = openMemoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    expect(thread.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    expect(thread.title).toBeNull()
    expect(thread.provider).toBeNull()
    expect(thread.model).toBeNull()
    expect(thread.effort).toBeNull()
    expect(thread.fastMode).toBe(false)
    expect(thread.providerSession).toBeNull()
    expect(thread.lastSeen).toEqual({})
    expect(thread.createdAt).toBeDefined()

    const fetched = getThread(db, thread.id)
    expect(fetched).toEqual(thread)
    expect(getThread(db, 'nonexistent')).toBeNull()
    db.close()
  })

  it('creates a thread with title and provider, and updates them', () => {
    const db = openMemoryDb()
    const thread = createThread(db, {
      notebookId: 'default',
      title: 'First Chat',
      provider: 'claude-code',
      model: 'sonnet',
      effort: 'high',
      fastMode: true,
    })
    expect(thread.title).toBe('First Chat')
    expect(thread.provider).toBe('claude-code')
    expect(thread.model).toBe('sonnet')
    expect(thread.effort).toBe('high')
    expect(thread.fastMode).toBe(true)

    const updated = updateThread(db, thread.id, {
      title: 'Updated Chat',
      provider: 'claude-code-2',
      model: 'haiku',
      effort: 'low',
      fastMode: false,
      providerSession: 'sess-abc',
      lastSeen: { src1: 'sha123' },
    })

    expect(updated).not.toBeNull()
    expect(updated?.title).toBe('Updated Chat')
    expect(updated?.provider).toBe('claude-code-2')
    expect(updated?.model).toBe('haiku')
    expect(updated?.effort).toBe('low')
    expect(updated?.fastMode).toBe(false)
    expect(updated?.providerSession).toBe('sess-abc')
    expect(updated?.lastSeen).toEqual({ src1: 'sha123' })

    const reloaded = getThread(db, thread.id)
    expect(reloaded).toEqual(updated)
    db.close()
  })

  it('lists threads newest first and respects limit', async () => {
    const db = openMemoryDb()
    const t1 = createThread(db, { notebookId: 'default', title: 'T1' })
    // Ensure distinct timestamps
    await new Promise((r) => setTimeout(r, 10))
    const t2 = createThread(db, { notebookId: 'default', title: 'T2' })
    await new Promise((r) => setTimeout(r, 10))
    const t3 = createThread(db, { notebookId: 'default', title: 'T3' })

    const all = listThreads(db, 'default')
    expect(all).toHaveLength(3)
    expect(all.map((t) => t.id)).toEqual([t3.id, t2.id, t1.id])

    const limited = listThreads(db, 'default', 2)
    expect(limited).toHaveLength(2)
    expect(limited.map((t) => t.id)).toEqual([t3.id, t2.id])
    db.close()
  })

  it('reloads thinking segments, and old messages without them unchanged (M25)', () => {
    const db = openMemoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    const old = addMessage(db, thread.id, {
      role: 'assistant',
      content: 'Before M25.',
      events: [{ type: 'tool_call', id: 'c', name: 'read', input: {}, at: 3 }],
    })
    const events = [
      { type: 'thinking' as const, text: 'Check the book.', at: 0, durationMs: 1400 },
      { type: 'tool_call' as const, id: 'd', name: 'read', input: {}, at: 0, startedAt: 5 },
      { type: 'tool_result' as const, id: 'd', output: 'ok', isError: false, durationMs: 800 },
      { type: 'done' as const, status: 'completed' as const, durationMs: 4000 },
    ]
    addMessage(db, thread.id, { role: 'assistant', content: 'After.', events })
    const [first, second] = getMessages(db, thread.id)
    expect(first).toEqual(old)
    expect(second?.events).toEqual(events)
    db.close()
  })

  it('adds and retrieves messages with events', () => {
    const db = openMemoryDb()
    const thread = createThread(db, { notebookId: 'default' })

    const userMsg = addMessage(db, thread.id, { role: 'user', content: 'Hello' })
    expect(userMsg.id).toBeGreaterThan(0)
    expect(userMsg.threadId).toBe(thread.id)
    expect(userMsg.role).toBe('user')
    expect(userMsg.content).toBe('Hello')
    expect(userMsg.events).toBeNull()
    expect(userMsg.effort).toBeNull()
    expect(userMsg.fastMode).toBe(false)

    const asstMsg = addMessage(db, thread.id, {
      role: 'assistant',
      content: 'Here is what I found.',
      events: [
        { type: 'tool_call', id: 'call_1', name: 'search', input: { query: 'test' } },
        { type: 'tool_result', id: 'call_1', output: 'ok', isError: false },
      ],
      model: 'claude-sonnet-4-4',
      effort: 'max',
      fastMode: true,
    })
    expect(asstMsg.role).toBe('assistant')
    expect(asstMsg.events).toHaveLength(2)
    expect(asstMsg.model).toBe('claude-sonnet-4-4')
    expect(asstMsg.effort).toBe('max')
    expect(asstMsg.fastMode).toBe(true)

    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual(userMsg)
    expect(messages[1]).toEqual(asstMsg)
    db.close()
  })

  it('deletes a thread and cascades messages', () => {
    const db = openMemoryDb()
    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'test message' })

    expect(deleteThread(db, thread.id)).toBe(true)
    expect(getThread(db, thread.id)).toBeNull()
    expect(getMessages(db, thread.id)).toHaveLength(0)
    expect(deleteThread(db, 'non-existent')).toBe(false)
    db.close()
  })

  it('validates rows and rejects malformed data without casts', () => {
    // Malformed thread row
    expect(() => toThread({ id: 123 } as unknown as Record<string, unknown>)).toThrow(
      'Malformed thread row',
    )
    expect(() =>
      toThread({
        id: 't-1',
        notebook_id: 'default',
        title: 42,
        created_at: '2026-01-01',
        last_seen_json: '{}',
      } as unknown as Record<string, unknown>),
    ).toThrow('title must be string or null')
    expect(() =>
      toThread({
        id: 't-1',
        notebook_id: 'default',
        title: 'Title',
        model: 123,
        created_at: '2026-01-01',
        last_seen_json: '{}',
      } as unknown as Record<string, unknown>),
    ).toThrow('model must be string or null')
    expect(() =>
      toThread({
        id: 't-1',
        notebook_id: 'default',
        title: 'Title',
        created_at: '2026-01-01',
        last_seen_json: 'not json',
      }),
    ).toThrow()
    expect(() =>
      toThread({
        id: 't-1',
        notebook_id: 'default',
        title: 'Title',
        created_at: '2026-01-01',
        last_seen_json: '{"k": 123}',
      }),
    ).toThrow('values must be strings')

    // Malformed message row
    expect(() => toMessage({ id: 'bad' } as unknown as Record<string, unknown>)).toThrow(
      'Malformed message row',
    )
    expect(() =>
      toMessage({
        id: 1,
        thread_id: 't-1',
        role: 'system',
        content: 'hello',
        created_at: '2026-01-01',
      }),
    ).toThrow('Invalid message role')
    expect(() =>
      toMessage({
        id: 1,
        thread_id: 't-1',
        role: 'user',
        content: 'hello',
        model: 999,
        created_at: '2026-01-01',
      } as unknown as Record<string, unknown>),
    ).toThrow('model must be string or null')
    expect(() =>
      toMessage({
        id: 1,
        thread_id: 't-1',
        role: 'user',
        content: 'hello',
        events_json: 'not-array',
        created_at: '2026-01-01',
      }),
    ).toThrow('events_json must be valid JSON')
    expect(() =>
      toMessage({
        id: 1,
        thread_id: 't-1',
        role: 'user',
        content: 'hello',
        events_json: '{"not": "array"}',
        created_at: '2026-01-01',
      }),
    ).toThrow('events_json must be a JSON array')
    expect(() =>
      toMessage({
        id: 1,
        thread_id: 't-1',
        role: 'user',
        content: 'hello',
        events_json: JSON.stringify([{ type: 'invalid_event_type' }]),
        created_at: '2026-01-01',
      }),
    ).toThrow('Invalid ChatEvent in events_json')
  })
})
