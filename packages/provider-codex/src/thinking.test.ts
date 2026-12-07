import { describe, expect, it } from 'vitest'
import { codexReasoningEvents, createCodexReasoningState } from './protocol.ts'

describe('Codex reasoning summaries (protocol shape, not recorded)', () => {
  it('maps summary deltas, splitting summary parts into paragraphs', () => {
    const state = createCodexReasoningState()
    const delta = (summaryIndex: number, text: string) =>
      codexReasoningEvents(
        'item/reasoning/summaryTextDelta',
        { itemId: 'r1', summaryIndex, delta: text },
        state,
      )
    expect([...delta(0, 'Look up '), ...delta(0, 'statx.'), ...delta(1, 'Then read it.')]).toEqual([
      { type: 'thinking', text: 'Look up ' },
      { type: 'thinking', text: 'statx.' },
      { type: 'thinking', text: '\n\nThen read it.' },
    ])
    // Completed items repeat streamed summaries and must not emit twice.
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r1', summary: ['Look up statx.', 'Then read it.'] } },
        state,
      ),
    ).toEqual([])
  })

  it('emits a completed reasoning item that never streamed, and nothing for an empty one', () => {
    const state = createCodexReasoningState()
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r2', summary: ['One.', 'Two.'] } },
        state,
      ),
    ).toEqual([{ type: 'thinking', text: 'One.\n\nTwo.' }])
    expect(
      codexReasoningEvents(
        'item/completed',
        { item: { type: 'reasoning', id: 'r3', summary: [] } },
        state,
      ),
    ).toEqual([])
    expect(codexReasoningEvents('item/agentMessage/delta', { delta: 'x' }, state)).toEqual([])
  })
})
