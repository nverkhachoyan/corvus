import type { MessageDto, TurnStreamEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import {
  chatRows,
  hasLiveTurnDraft,
  IDLE_TURN_STATE,
  isTurnStreaming,
  storedTurnEnd,
  type TurnAction,
  type TurnState,
  turnAnnouncement,
  turnEvents,
  turnMessageId,
  turnReducer,
  turnTerminal,
  turnText,
  turnWriting,
  writingLabel,
} from './turn.ts'

function makeMessage(role: 'user' | 'assistant', content: string): MessageDto {
  return {
    id: role === 'user' ? 1 : 2,
    threadId: 'thread-1',
    role,
    content,
    events: [],
    model: role === 'assistant' ? 'claude-opus-5-5' : null,
    effort: null,
    fastMode: false,
    createdAt: '2026-04-12T10:00:00.000Z',
  }
}

function runActions(
  actions: readonly TurnAction[],
  initial: TurnState = IDLE_TURN_STATE,
): TurnState {
  return actions.reduce(turnReducer, initial)
}

function stream(event: TurnStreamEvent): TurnAction {
  return { type: 'stream', event }
}

describe('turnReducer', () => {
  it('handles a full successful event sequence', () => {
    const toolCall = { type: 'tool_call' as const, id: 'tc-1', name: 'read_file', input: {} }
    const toolResult = {
      type: 'tool_result' as const,
      id: 'tc-1',
      output: 'ok',
      isError: false,
    }

    const mid = runActions([
      { type: 'start' },
      stream({ type: 'user_message', message: makeMessage('user', 'hi') }),
      stream({ type: 'event', event: { type: 'model', model: 'claude-opus-5-5' } }),
      stream({ type: 'event', event: toolCall }),
      stream({ type: 'event', event: toolResult }),
      stream({ type: 'event', event: { type: 'text', text: 'Hello ' } }),
      stream({ type: 'event', event: { type: 'text', text: 'world' } }),
    ])

    expect(mid.status).toBe('running')
    expect(isTurnStreaming(mid)).toBe(true)
    expect(turnText(mid)).toBe('Hello world')
    expect(turnEvents(mid)).toEqual([toolCall, toolResult])
    expect(hasLiveTurnDraft(mid)).toBe(true)
    expect(turnAnnouncement(mid)).toBe('Corvus is answering…')

    const finished = runActions(
      [
        stream({ type: 'event', event: { type: 'done', status: 'completed' } }),
        stream({ type: 'assistant_message', message: makeMessage('assistant', 'Hello world') }),
        { type: 'stream_end' },
      ],
      mid,
    )

    // The content stays until the stored message is in the thread (ChatView swaps them).
    expect(finished).toEqual({
      status: 'done',
      text: 'Hello world',
      events: [toolCall, toolResult, { type: 'done', status: 'completed' }],
      announced: true,
      messageId: 2,
    })
    expect(turnMessageId(finished)).toBe(2)
    expect(isTurnStreaming(finished)).toBe(false)
    expect(turnTerminal(finished)).toBeNull()
    expect(turnAnnouncement(finished)).toBe('Response complete')
  })

  it('keeps a failed turn and notes its stored message', () => {
    const afterDone = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'partial answer' } }),
      stream({ type: 'event', event: { type: 'done', status: 'failed', error: 'Rate limited' } }),
    ])

    expect(afterDone.status).toBe('running')
    expect(turnTerminal(afterDone)).toEqual({ status: 'failed', error: 'Rate limited' })

    const afterMessage = runActions(
      [
        stream({ type: 'assistant_message', message: makeMessage('assistant', 'partial answer') }),
        { type: 'stream_end' },
      ],
      afterDone,
    )

    expect(afterMessage).toEqual({
      status: 'failed',
      text: 'partial answer',
      events: [{ type: 'done', status: 'failed', error: 'Rate limited' }],
      error: 'Rate limited',
      messageId: 2,
    })
    expect(hasLiveTurnDraft(afterMessage)).toBe(true)
    expect(turnAnnouncement(afterMessage)).toBe('Turn failed: Rate limited')
  })

  it('keeps an interrupted turn and notes its stored message', () => {
    const state = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'partial' } }),
      stream({ type: 'event', event: { type: 'done', status: 'interrupted' } }),
      stream({ type: 'assistant_message', message: makeMessage('assistant', 'partial') }),
      { type: 'stream_end' },
    ])

    expect(state).toEqual({
      status: 'interrupted',
      text: 'partial',
      events: [{ type: 'done', status: 'interrupted' }],
      error: null,
      messageId: 2,
    })
    expect(hasLiveTurnDraft(state)).toBe(true)
    expect(turnAnnouncement(state)).toBe('Response interrupted')
  })

  it('notes the stored message if assistant_message lands after stream_end', () => {
    const ended = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'buffered' } }),
      stream({ type: 'event', event: { type: 'done', status: 'completed' } }),
      { type: 'stream_end' },
    ])

    expect(ended).toEqual({
      status: 'done',
      text: 'buffered',
      events: [{ type: 'done', status: 'completed' }],
      announced: false,
      messageId: null,
    })
    expect(hasLiveTurnDraft(ended)).toBe(true)
    expect(turnAnnouncement(ended)).toBe('')

    const afterLateMessage = turnReducer(
      ended,
      stream({ type: 'assistant_message', message: makeMessage('assistant', 'buffered') }),
    )
    expect(afterLateMessage).toEqual({
      status: 'done',
      text: 'buffered',
      events: [{ type: 'done', status: 'completed' }],
      announced: true,
      messageId: 2,
    })
    expect(turnAnnouncement(afterLateMessage)).toBe('Response complete')
  })

  it('keeps partial output on stream error event without assistant_message', () => {
    const state = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'partial' } }),
      stream({ type: 'error', error: 'Upstream closed' }),
      { type: 'stream_end' },
    ])

    expect(state).toEqual({
      status: 'failed',
      text: 'partial',
      events: [],
      error: 'Upstream closed',
      messageId: null,
    })
    expect(turnAnnouncement(state)).toBe('Turn failed: Upstream closed')
  })

  it('handles client abort and network failure while preserving streamed content', () => {
    const running = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'halfway' } }),
    ])

    const aborted = turnReducer(running, { type: 'abort' })
    expect(aborted).toEqual({
      status: 'interrupted',
      text: 'halfway',
      events: [],
      error: 'Stopped by user',
      messageId: null,
    })

    const failed = turnReducer(running, { type: 'fail', error: 'Network error' })
    expect(failed).toEqual({
      status: 'failed',
      text: 'halfway',
      events: [],
      error: 'Network error',
      messageId: null,
    })
  })

  it('returns to idle when stream ends empty without assistant_message (e.g. attach 404)', () => {
    const state = runActions([{ type: 'start' }, { type: 'stream_end' }])
    expect(state).toEqual(IDLE_TURN_STATE)
    expect(hasLiveTurnDraft(state)).toBe(false)
    expect(turnAnnouncement(state)).toBe('')
  })

  it('resets back to idle on reset', () => {
    const failed = runActions([{ type: 'start' }, { type: 'fail', error: 'boom' }])
    expect(turnReducer(failed, { type: 'reset' })).toEqual(IDLE_TURN_STATE)
  })
})

describe('chatRows', () => {
  const message = (id: number, role: 'user' | 'assistant'): MessageDto => ({
    ...makeMessage(role, ''),
    id,
  })
  const ids = (rows: ReturnType<typeof chatRows>['rows']) =>
    rows.map((r) => (r.kind === 'user' ? r.message.id : r.versions.map((v) => v.id)))

  it('keys each answer by the prompt it answers, and the live one by the last prompt', () => {
    const { rows, live } = chatRows([
      message(1, 'user'),
      message(2, 'assistant'),
      message(3, 'user'),
    ])
    expect(rows[1]).toMatchObject({ kind: 'answer', key: 'answer-1' })
    expect(live).toBe('answer-3')
  })

  it('gives the stored answer the key the live one had', () => {
    const before = chatRows([message(1, 'user')])
    const after = chatRows([message(1, 'user'), message(2, 'assistant')])
    expect(after.rows[1]).toMatchObject({ key: before.live })
  })

  it('keeps answers to one prompt together as versions, and a regenerated one live under their key', () => {
    const { rows, live } = chatRows([
      message(1, 'user'),
      message(2, 'assistant'),
      message(3, 'assistant'),
    ])
    expect(ids(rows)).toEqual([1, [2, 3]])
    expect(live).toBe('answer-1')
  })

  it('keys an answer without a prompt by its id', () => {
    const { rows, live } = chatRows([message(2, 'assistant')])
    expect(rows[0]).toMatchObject({ key: 'message-2' })
    expect(live).toBe('answer-live')
  })
})

describe('tool input progress', () => {
  const input = (chars: number): TurnAction =>
    stream({
      type: 'event',
      event: { type: 'tool_input', id: 't1', name: 'render_explorer', chars },
    })

  it('tracks the call being written until it arrives, without adding it to the events', () => {
    const writing = runActions([{ type: 'start' }, input(0), input(6200)])
    expect(turnWriting(writing)).toEqual({ id: 't1', name: 'render_explorer', chars: 6200 })
    expect(turnEvents(writing)).toEqual([])

    const arrived = turnReducer(
      writing,
      stream({
        type: 'event',
        event: { type: 'tool_call', id: 't1', name: 'render_explorer', input: {} },
      }),
    )
    expect(turnWriting(arrived)).toBeNull()
    expect(turnEvents(arrived)).toHaveLength(1)
  })

  it('names what is being written, with its size once it passes a kilobyte', () => {
    expect(writingLabel({ id: 'a', name: 'render_explorer', chars: 300 })).toBe(
      'Writing the explorer…',
    )
    expect(writingLabel({ id: 'a', name: 'render_explorer', chars: 6200 })).toBe(
      'Writing the explorer… 6 KB',
    )
    expect(writingLabel({ id: 'a', name: 'save_quiz', chars: 2048 })).toBe('Writing the quiz… 2 KB')
    expect(writingLabel({ id: 'a', name: 'search', chars: 2048 })).toBeNull()
  })
})

describe('storedTurnEnd', () => {
  it('reads a stopped or failed ending from saved events', () => {
    expect(storedTurnEnd(null)).toBeNull()
    expect(storedTurnEnd([])).toBeNull()
    expect(storedTurnEnd([{ type: 'done', status: 'completed', durationMs: 5 }])).toBeNull()
    expect(storedTurnEnd([{ type: 'done', status: 'interrupted' }])).toEqual({
      status: 'interrupted',
      error: null,
    })
    expect(
      storedTurnEnd([
        { type: 'tool_call', id: 't1', name: 'edit_file', input: {} },
        { type: 'done', status: 'failed', error: 'Rate limited' },
      ]),
    ).toEqual({ status: 'failed', error: 'Rate limited' })
  })
})
