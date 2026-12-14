import type { TurnStreamEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import { bufferEvent, createTurnRegistry } from './turns.ts'

const text = (t: string): TurnStreamEvent => ({ type: 'event', event: { type: 'text', text: t } })
const input = (id: string, chars: number): TurnStreamEvent => ({
  type: 'event',
  event: { type: 'tool_input', id, name: 'render_explorer', chars },
})

describe('bufferEvent', () => {
  it('joins streamed text and keeps only the latest input progress of a call', () => {
    const backlog: TurnStreamEvent[] = []
    for (const event of [
      text('Ow'),
      text('ls '),
      input('a', 0),
      input('a', 1024),
      input('a', 2048),
      { type: 'event', event: { type: 'tool_call', id: 'a', name: 'render_explorer', input: {} } },
      text('Done'),
    ] satisfies TurnStreamEvent[]) {
      bufferEvent(backlog, event)
    }
    expect(backlog).toEqual([
      text('Owls '),
      input('a', 2048),
      { type: 'event', event: { type: 'tool_call', id: 'a', name: 'render_explorer', input: {} } },
      text('Done'),
    ])
  })

  it('keeps progress for different calls apart', () => {
    const backlog: TurnStreamEvent[] = []
    bufferEvent(backlog, input('a', 1024))
    bufferEvent(backlog, input('b', 0))
    expect(backlog).toEqual([input('a', 1024), input('b', 0)])
  })
})

describe('bufferEvent thinking', () => {
  const think = (t: string, durationMs?: number): TurnStreamEvent => ({
    type: 'event',
    event: {
      type: 'thinking',
      text: t,
      at: 0,
      ...(durationMs === undefined ? {} : { durationMs }),
    },
  })

  it('joins a segment and its closing duration, and starts a new one after it', () => {
    const backlog: TurnStreamEvent[] = []
    for (const event of [think('Look '), think('it up.'), think('', 1200), think('Next.')]) {
      bufferEvent(backlog, event)
    }
    expect(backlog).toEqual([think('Look it up.', 1200), think('Next.')])
  })
})

describe('TurnRegistry.stop', () => {
  it('aborts the turn and waits for it to end', async () => {
    const turns = createTurnRegistry()
    let ended = false
    turns.start('t1', async (_emit, signal) => {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      await new Promise((resolve) => setTimeout(resolve, 10))
      ended = true
    })
    expect(await turns.stop('t1')).toBe(true)
    expect(ended).toBe(true)
    expect(turns.isActive('t1')).toBe(false)
    expect(await turns.stop('t1')).toBe(true)
  })

  it('gives up after the timeout when a turn ignores the abort', async () => {
    const turns = createTurnRegistry()
    let release = () => {}
    turns.start(
      't1',
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    expect(await turns.stop('t1', 20)).toBe(false)
    expect(turns.isActive('t1')).toBe(true)
    release()
  })
})
