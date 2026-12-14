import type { ChatEvent, MessageDto, TurnStreamEvent } from '@corvus/shared/chat'
import { appendLiveEvent } from './thinking.ts'

export type TerminalStatus = 'failed' | 'interrupted'

export type ToolInput = { readonly id: string; readonly name: string; readonly chars: number }

export type TurnState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'running'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly model: string | null
      /** Tool call whose input is still streaming before `tool_call` arrives. */
      readonly writing: ToolInput | null
      readonly terminal: {
        readonly status: TerminalStatus
        readonly error: string | null
      } | null
    }
  | {
      readonly status: 'done'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly announced: boolean
      readonly messageId: number | null
    }
  | {
      readonly status: 'failed'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly error: string | null
      readonly messageId: number | null
    }
  | {
      readonly status: 'interrupted'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly error: string | null
      readonly messageId: number | null
    }

export type TurnAction =
  | { readonly type: 'start' }
  | { readonly type: 'reset' }
  | { readonly type: 'stream'; readonly event: TurnStreamEvent }
  | { readonly type: 'stream_end' }
  | { readonly type: 'abort' }
  | { readonly type: 'fail'; readonly error: string }

export const IDLE_TURN_STATE: TurnState = { status: 'idle' }

// Finished turns retain text, events, and messageId until the stored message lands in the thread.

export function turnReducer(state: TurnState, action: TurnAction): TurnState {
  switch (action.type) {
    case 'start':
      return {
        status: 'running',
        text: '',
        events: [],
        model: null,
        writing: null,
        terminal: null,
      }

    case 'reset':
      return IDLE_TURN_STATE

    case 'stream':
      return applyStreamEvent(state, action.event)

    case 'stream_end': {
      if (state.status !== 'running') return state
      if (state.terminal !== null) {
        return {
          status: state.terminal.status,
          text: state.text,
          events: state.events,
          error: state.terminal.error,
          messageId: null,
        }
      }
      if (state.text.length > 0 || state.events.some((e) => e.type !== 'done')) {
        return {
          status: 'done',
          text: state.text,
          events: state.events,
          announced: false,
          messageId: null,
        }
      }
      return IDLE_TURN_STATE
    }

    case 'abort': {
      if (state.status === 'running') {
        return {
          status: 'interrupted',
          text: state.text,
          events: state.events,
          error: state.terminal?.error ?? 'Stopped by user',
          messageId: null,
        }
      }
      if (state.status === 'idle') {
        return {
          status: 'interrupted',
          text: '',
          events: [],
          error: 'Stopped by user',
          messageId: null,
        }
      }
      const existingError =
        state.status === 'failed' || state.status === 'interrupted' ? state.error : null
      return {
        status: 'interrupted',
        text: state.text,
        events: state.events,
        error: existingError ?? 'Stopped by user',
        messageId: state.messageId,
      }
    }

    case 'fail': {
      if (state.status === 'idle') {
        return {
          status: 'failed',
          text: '',
          events: [],
          error: action.error,
          messageId: null,
        }
      }
      return {
        status: 'failed',
        text: state.text,
        events: state.events,
        error: action.error,
        messageId: state.status === 'running' ? null : state.messageId,
      }
    }
  }
}

function applyStreamEvent(state: TurnState, streamEvent: TurnStreamEvent): TurnState {
  switch (streamEvent.type) {
    case 'user_message':
      return state

    case 'event': {
      if (state.status !== 'running') return state
      const ev = streamEvent.event
      if (ev.type === 'model') {
        return { ...state, model: ev.model }
      }
      if (ev.type === 'text') {
        return { ...state, text: state.text + ev.text }
      }
      if (ev.type === 'tool_input') {
        return { ...state, writing: { id: ev.id, name: ev.name, chars: ev.chars } }
      }
      if (ev.type === 'tool_call') {
        const writing = state.writing?.id === ev.id ? null : state.writing
        return { ...state, writing, events: [...state.events, ev] }
      }
      if (ev.type === 'tool_result') {
        return { ...state, events: [...state.events, ev] }
      }
      if (ev.type === 'thinking') {
        return { ...state, events: appendLiveEvent(state.events, ev) }
      }
      if (ev.type === 'done') {
        // Kept for the turn's duration in the tool summary.
        const events = [...state.events, ev]
        if (ev.status === 'completed') return { ...state, events }
        return {
          ...state,
          events,
          terminal: {
            status: ev.status,
            error: ev.error ?? state.terminal?.error ?? null,
          },
        }
      }
      return state
    }

    case 'assistant_message': {
      const messageId = streamEvent.message.id
      if (state.status === 'running') {
        if (state.terminal !== null) {
          return {
            status: state.terminal.status,
            text: state.text,
            events: state.events,
            error: state.terminal.error,
            messageId,
          }
        }
        return {
          status: 'done',
          text: state.text,
          events: state.events,
          announced: true,
          messageId,
        }
      }
      if (state.status === 'done') return { ...state, announced: true, messageId }
      if (state.status === 'failed' || state.status === 'interrupted') {
        return { ...state, messageId }
      }
      return state
    }

    case 'error': {
      if (state.status === 'running') {
        return {
          ...state,
          terminal: { status: 'failed', error: streamEvent.error },
        }
      }
      if (state.status === 'idle') {
        return {
          status: 'failed',
          text: '',
          events: [],
          error: streamEvent.error,
          messageId: null,
        }
      }
      return {
        status: 'failed',
        text: state.text,
        events: state.events,
        error: streamEvent.error,
        messageId: state.messageId,
      }
    }
  }
}

export function turnWriting(state: TurnState): ToolInput | null {
  return state.status === 'running' ? state.writing : null
}

export function writingLabel(input: ToolInput): string | null {
  const what =
    input.name === 'render_explorer'
      ? 'Writing the explorer'
      : input.name === 'save_quiz'
        ? 'Writing the quiz'
        : input.name === 'save_flashcards'
          ? 'Writing the cards'
          : null
  if (what === null) return null
  return input.chars < 1024 ? `${what}…` : `${what}… ${Math.round(input.chars / 1024)} KB`
}

export function isTurnStreaming(state: TurnState): boolean {
  return state.status === 'running'
}

export function turnText(state: TurnState): string {
  return state.status === 'idle' ? '' : state.text
}

export function turnEvents(state: TurnState): readonly ChatEvent[] {
  return state.status === 'idle' ? [] : state.events
}

export function turnTerminal(
  state: TurnState,
): { readonly status: TerminalStatus; readonly error: string | null } | null {
  if (state.status === 'running') return state.terminal
  if (state.status === 'failed' || state.status === 'interrupted') {
    return { status: state.status, error: state.error }
  }
  return null
}

/** How a saved answer ended, when it was stopped or failed rather than completed. */
export function storedTurnEnd(
  events: readonly ChatEvent[] | null,
): { readonly status: TerminalStatus; readonly error: string | null } | null {
  const done = events?.findLast((event) => event.type === 'done')
  if (done?.type !== 'done' || done.status === 'completed') return null
  return { status: done.status, error: done.error ?? null }
}

export function turnMessageId(state: TurnState): number | null {
  return state.status === 'done' || state.status === 'failed' || state.status === 'interrupted'
    ? state.messageId
    : null
}

export function hasLiveTurnDraft(state: TurnState): boolean {
  if (state.status === 'idle') return false
  if (state.status === 'done') return state.text.length > 0 || state.events.length > 0
  return true
}

export function turnAnnouncement(state: TurnState): string {
  if (state.status === 'running') return 'Corvus is answering…'
  if (state.status === 'failed') return `Turn failed: ${state.error ?? 'Unknown error'}`
  if (state.status === 'interrupted') return 'Response interrupted'
  if (state.status === 'done' && state.announced) return 'Response complete'
  return ''
}

export type ChatRow =
  | { kind: 'user'; message: MessageDto }
  | { kind: 'answer'; key: string; versions: MessageDto[]; prompt: MessageDto | null }

// Key answer rows by their prompt so a live turn and its stored message share one component key.
export function chatRows(messages: readonly MessageDto[]): { rows: ChatRow[]; live: string } {
  const rows: ChatRow[] = []
  let prompt: MessageDto | null = null
  for (const message of messages) {
    if (message.role === 'user') {
      rows.push({ kind: 'user', message })
      prompt = message
      continue
    }
    const last = rows[rows.length - 1]
    if (last?.kind === 'answer') {
      last.versions.push(message)
    } else {
      const key = prompt ? `answer-${prompt.id}` : `message-${message.id}`
      rows.push({ kind: 'answer', key, versions: [message], prompt })
    }
  }
  const last = rows[rows.length - 1]
  const live =
    last?.kind === 'user'
      ? `answer-${last.message.id}`
      : last?.kind === 'answer' && last.prompt
        ? last.key
        : 'answer-live'
  return { rows, live }
}
