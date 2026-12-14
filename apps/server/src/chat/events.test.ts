import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import {
  createEventStamper,
  MAX_STORED_ERROR_CHARS,
  MAX_THINKING_CHARS,
  storedEvents,
  THINKING_CUT_MARKER,
} from './events.ts'

function clock(...times: number[]) {
  let i = 0
  return () => times[Math.min(i++, times.length - 1)] ?? 0
}

describe('createEventStamper', () => {
  it('stamps thinking with where it began and closes the segment with its duration', () => {
    const stamp = createEventStamper(clock(1000, 4000, 5000, 6200))
    const out = [
      ...stamp({ type: 'thinking', text: 'Find ' }, 0),
      ...stamp({ type: 'thinking', text: 'statx.' }, 0),
      ...stamp({ type: 'tool_call', id: 't1', name: 'search', input: {} }, 0),
      ...stamp({ type: 'tool_result', id: 't1', output: 'ok', isError: false }, 0),
      ...stamp({ type: 'text', text: 'Answer' }, 0),
    ]
    expect(out).toEqual([
      { type: 'thinking', text: 'Find ', at: 0 },
      { type: 'thinking', text: 'statx.', at: 0 },
      { type: 'thinking', text: '', at: 0, durationMs: 3000 },
      { type: 'tool_call', id: 't1', name: 'search', input: {}, at: 0, startedAt: 5000 },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false, durationMs: 1200 },
      { type: 'text', text: 'Answer' },
    ])
  })

  it('closes an open segment before done and drops empty provider deltas', () => {
    const stamp = createEventStamper(clock(0, 2500))
    expect(stamp({ type: 'thinking', text: '' }, 3)).toEqual([])
    stamp({ type: 'thinking', text: 'Hmm' }, 3)
    expect(stamp({ type: 'done', status: 'interrupted' }, 3)).toEqual([
      { type: 'thinking', text: '', at: 3, durationMs: 2500 },
      { type: 'done', status: 'interrupted' },
    ])
  })
})

describe('storedEvents', () => {
  it('merges thinking deltas into segments and keeps tools and the turn duration', () => {
    const events: ChatEvent[] = [
      { type: 'session', sessionId: 's' },
      { type: 'thinking', text: 'Look ', at: 0 },
      { type: 'thinking', text: 'it up.', at: 0 },
      { type: 'thinking', text: '', at: 0, durationMs: 2000 },
      { type: 'tool_input', id: 't1', name: 'search', chars: 0 },
      { type: 'tool_call', id: 't1', name: 'search', input: {}, at: 0, startedAt: 1 },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false, durationMs: 900 },
      { type: 'thinking', text: 'Now answer.', at: 0 },
      { type: 'thinking', text: '', at: 0, durationMs: 500 },
      { type: 'text', text: 'The answer.' },
      { type: 'done', status: 'completed', durationMs: 4200 },
    ]
    expect(storedEvents(events)).toEqual([
      { type: 'thinking', text: 'Look it up.', at: 0, durationMs: 2000 },
      { type: 'tool_call', id: 't1', name: 'search', input: {}, at: 0, startedAt: 1 },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false, durationMs: 900 },
      { type: 'thinking', text: 'Now answer.', at: 0, durationMs: 500 },
      { type: 'done', status: 'completed', durationMs: 4200 },
    ])
  })

  it('cuts a long segment with a marker', () => {
    const chunk = 'x'.repeat(1000)
    const events: ChatEvent[] = Array.from({ length: 30 }, () => ({
      type: 'thinking' as const,
      text: chunk,
      at: 0,
    }))
    const [segment] = storedEvents(events)
    expect(segment?.type === 'thinking' && segment.text).toBe(
      'x'.repeat(MAX_THINKING_CHARS) + THINKING_CUT_MARKER,
    )
  })

  it('keeps why a turn failed, capped, and no error on a completed one', () => {
    expect(
      storedEvents([{ type: 'done', status: 'failed', error: 'Rate limited', durationMs: 10 }]),
    ).toEqual([{ type: 'done', status: 'failed', error: 'Rate limited', durationMs: 10 }])
    expect(storedEvents([{ type: 'done', status: 'completed', error: 'stray' }])).toEqual([
      { type: 'done', status: 'completed' },
    ])
    const [done] = storedEvents([{ type: 'done', status: 'failed', error: 'e'.repeat(5000) }])
    expect(done?.type === 'done' && done.error).toBe(`${'e'.repeat(MAX_STORED_ERROR_CHARS)}…`)
  })
})
