import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import {
  appendLiveEvent,
  formatDuration,
  thinkingSegments,
  thoughtLabel,
  toolDurationLabel,
  turnDurationLabel,
  unfinishedToolCallId,
} from './thinking.logic.ts'

const think = (text: string, at = 0, durationMs?: number): ChatEvent => ({
  type: 'thinking',
  text,
  at,
  ...(durationMs === undefined ? {} : { durationMs }),
})
const call = (id: string, at = 0): ChatEvent => ({
  type: 'tool_call',
  id,
  name: 'read',
  input: {},
  at,
})
const result = (id: string): ChatEvent => ({ type: 'tool_result', id, output: '', isError: false })

describe('thinkingSegments', () => {
  it('joins live deltas until Corvus closes the segment', () => {
    const events = [think('Find '), think('it.'), think('', 0, 3000), call('a'), result('a')]
    expect(thinkingSegments(events)).toEqual([
      { key: 'thinking-0', at: 0, seq: 0, text: 'Find it.', durationMs: 3000 },
    ])
  })

  it('keeps stored segments apart and leaves the last one open while it streams', () => {
    const events = [think('One.', 0, 1000), call('a'), result('a'), think('Two', 0)]
    expect(thinkingSegments(events)).toEqual([
      { key: 'thinking-0', at: 0, seq: 0, text: 'One.', durationMs: 1000 },
      { key: 'thinking-3', at: 0, seq: 3, text: 'Two', durationMs: null },
    ])
  })

  it('starts a new segment after a tool call even without a closing delta', () => {
    const events = [think('One.'), call('a'), think('Two.')]
    expect(thinkingSegments(events).map((s) => s.text)).toEqual(['One.', 'Two.'])
  })

  it('drops empty segments and returns none for old messages', () => {
    expect(thinkingSegments([think('  ', 0, 10)])).toEqual([])
    expect(thinkingSegments([call('a'), result('a')])).toEqual([])
  })
})

describe('appendLiveEvent', () => {
  it('joins deltas into the open segment and closes it with the duration', () => {
    let events: ChatEvent[] = []
    for (const e of [think('A'), think('B'), think('', 0, 900), think('C', 4)]) {
      events = appendLiveEvent(events, e)
    }
    expect(events).toEqual([think('AB', 0, 900), think('C', 4)])
  })
})

describe('durations', () => {
  it('formats tool, turn and thought durations', () => {
    expect(formatDuration(1234)).toBe('1.2s')
    expect(formatDuration(14_400)).toBe('14s')
    expect(formatDuration(125_000)).toBe('2m 5s')
    expect(toolDurationLabel(undefined)).toBeNull()
    expect(toolDurationLabel(499)).toBeNull()
    expect(toolDurationLabel(500)).toBe('0.5s')
    expect(thoughtLabel(14_200)).toBe('Thought for 14s')
    expect(thoughtLabel(200)).toBe('Thought for 1s')
    expect(thoughtLabel(null)).toBe('Thought')
    expect(turnDurationLabel([{ type: 'done', status: 'completed', durationMs: 18_300 }])).toBe(
      '18s',
    )
    expect(turnDurationLabel([call('a')])).toBeNull()
  })
})

describe('unfinishedToolCallId', () => {
  it('names the call still waiting for its result', () => {
    expect(unfinishedToolCallId([call('a'), result('a'), call('b')])).toBe('b')
    expect(unfinishedToolCallId([call('a'), result('a')])).toBeNull()
  })
})
