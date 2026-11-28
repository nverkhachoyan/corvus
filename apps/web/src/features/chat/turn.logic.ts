import type { ChatEvent, TurnStreamEvent } from '@corvus/shared'

export type TerminalStatus = 'failed' | 'interrupted'

export type TurnState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'running'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly model: string | null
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
    }
  | {
      readonly status: 'failed'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly error: string | null
    }
  | {
      readonly status: 'interrupted'
      readonly text: string
      readonly events: readonly ChatEvent[]
      readonly error: string | null
    }

export type TurnAction =
  | { readonly type: 'start' }
  | { readonly type: 'reset' }
  | { readonly type: 'stream'; readonly event: TurnStreamEvent }
  | { readonly type: 'stream_end' }
  | { readonly type: 'abort' }
  | { readonly type: 'fail'; readonly error: string }

export const IDLE_TURN_STATE: TurnState = { status: 'idle' }

export function turnReducer(state: TurnState, action: TurnAction): TurnState {
  switch (action.type) {
    case 'start':
      return {
        status: 'running',
        text: '',
        events: [],
        model: null,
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
        }
      }
      if (state.text.length > 0 || state.events.length > 0) {
        return {
          status: 'done',
          text: state.text,
          events: state.events,
          announced: false,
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
        }
      }
      if (state.status === 'idle') {
        return {
          status: 'interrupted',
          text: '',
          events: [],
          error: 'Stopped by user',
        }
      }
      const existingError =
        state.status === 'failed' || state.status === 'interrupted' ? state.error : null
      return {
        status: 'interrupted',
        text: state.text,
        events: state.events,
        error: existingError ?? 'Stopped by user',
      }
    }

    case 'fail': {
      if (state.status === 'idle') {
        return {
          status: 'failed',
          text: '',
          events: [],
          error: action.error,
        }
      }
      return {
        status: 'failed',
        text: state.text,
        events: state.events,
        error: action.error,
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
      if (ev.type === 'tool_call' || ev.type === 'tool_result') {
        return { ...state, events: [...state.events, ev] }
      }
      if (ev.type === 'done' && (ev.status === 'failed' || ev.status === 'interrupted')) {
        return {
          ...state,
          terminal: {
            status: ev.status,
            error: ev.error ?? state.terminal?.error ?? null,
          },
        }
      }
      return state
    }

    case 'assistant_message': {
      if (state.status === 'running') {
        if (state.terminal !== null) {
          return {
            status: state.terminal.status,
            text: '',
            events: [],
            error: state.terminal.error,
          }
        }
        return {
          status: 'done',
          text: '',
          events: [],
          announced: true,
        }
      }
      if (state.status === 'failed' || state.status === 'interrupted') {
        return {
          ...state,
          text: '',
          events: [],
        }
      }
      if (state.status === 'done') {
        return {
          status: 'done',
          text: '',
          events: [],
          announced: true,
        }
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
        }
      }
      return {
        status: 'failed',
        text: state.text,
        events: state.events,
        error: streamEvent.error,
      }
    }
  }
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
