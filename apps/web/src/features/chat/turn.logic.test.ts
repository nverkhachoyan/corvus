import type { MessageDto, TurnStreamEvent } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import {
  hasLiveTurnDraft,
  IDLE_TURN_STATE,
  isTurnStreaming,
  type TurnAction,
  type TurnState,
  turnAnnouncement,
  turnEvents,
  turnReducer,
  turnTerminal,
  turnText,
} from './turn.logic.ts'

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

    expect(finished).toEqual({ status: 'done', text: '', events: [], announced: true })
    expect(isTurnStreaming(finished)).toBe(false)
    expect(hasLiveTurnDraft(finished)).toBe(false)
    expect(turnTerminal(finished)).toBeNull()
    expect(turnAnnouncement(finished)).toBe('Response complete')
  })

  it('clears streamed text when assistant_message lands after a failed done event', () => {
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
      text: '',
      events: [],
      error: 'Rate limited',
    })
    expect(hasLiveTurnDraft(afterMessage)).toBe(true)
    expect(turnAnnouncement(afterMessage)).toBe('Turn failed: Rate limited')
  })

  it('clears streamed text when assistant_message lands after an interrupted done event', () => {
    const state = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'partial' } }),
      stream({ type: 'event', event: { type: 'done', status: 'interrupted' } }),
      stream({ type: 'assistant_message', message: makeMessage('assistant', 'partial') }),
      { type: 'stream_end' },
    ])

    expect(state).toEqual({
      status: 'interrupted',
      text: '',
      events: [],
      error: null,
    })
    expect(hasLiveTurnDraft(state)).toBe(true)
    expect(turnAnnouncement(state)).toBe('Response interrupted')
  })

  it('clears streamed draft if assistant_message lands after stream_end already settled', () => {
    const ended = runActions([
      { type: 'start' },
      stream({ type: 'event', event: { type: 'text', text: 'buffered' } }),
      stream({ type: 'event', event: { type: 'done', status: 'completed' } }),
      { type: 'stream_end' },
    ])

    expect(ended).toEqual({ status: 'done', text: 'buffered', events: [], announced: false })
    expect(hasLiveTurnDraft(ended)).toBe(true)
    expect(turnAnnouncement(ended)).toBe('')

    const afterLateMessage = turnReducer(
      ended,
      stream({ type: 'assistant_message', message: makeMessage('assistant', 'buffered') }),
    )
    expect(afterLateMessage).toEqual({ status: 'done', text: '', events: [], announced: true })
    expect(hasLiveTurnDraft(afterLateMessage)).toBe(false)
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
    })

    const failed = turnReducer(running, { type: 'fail', error: 'Network error' })
    expect(failed).toEqual({
      status: 'failed',
      text: 'halfway',
      events: [],
      error: 'Network error',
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
