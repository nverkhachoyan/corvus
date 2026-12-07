import type { ChatEvent, TurnStreamEvent } from '@corvus/shared/chat'

type Listener = (event: TurnStreamEvent) => void

type ActiveTurn = {
  controller: AbortController
  /** Every event so far, so a client that (re)attaches can catch up. */
  events: TurnStreamEvent[]
  listeners: Set<Listener>
  finished: Promise<void>
}

export type TurnSubscription = {
  /** Events emitted before subscribing, oldest first. */
  backlog: TurnStreamEvent[]
  /** Resolves when the turn ends. */
  finished: Promise<void>
  unsubscribe: () => void
}

/**
 * Chat turns that outlive the HTTP request that started them. A client closing its stream
 * (switching threads, reloading) only detaches; the turn keeps running and is stored as
 * usual. Only `cancel` stops it.
 */
export type TurnRegistry = {
  isActive(threadId: string): boolean
  /**
   * Starts `run` for a thread. `emit` buffers an event and forwards it to subscribers;
   * `signal` aborts when the turn is cancelled. Returns false if one is already running.
   */
  start(
    threadId: string,
    run: (emit: (event: TurnStreamEvent) => void, signal: AbortSignal) => Promise<void>,
  ): boolean
  subscribe(threadId: string, listener: Listener): TurnSubscription | null
  cancel(threadId: string): boolean
  /** Cancels every running turn and waits for them to finish. */
  cancelAll(): Promise<void>
}

/**
 * Adds an event to a turn's backlog. Text and thinking streamed in small pieces are joined, and a tool call's
 * input progress replaces the previous one, so a client that attaches late replays the same turn
 * from a short backlog.
 */
export function bufferEvent(backlog: TurnStreamEvent[], event: TurnStreamEvent): void {
  const last = backlog[backlog.length - 1]
  if (event.type === 'event' && last?.type === 'event') {
    const next = event.event
    const prev = last.event
    if (next.type === 'text' && prev.type === 'text') {
      backlog[backlog.length - 1] = {
        type: 'event',
        event: { type: 'text', text: prev.text + next.text },
      }
      return
    }
    if (next.type === 'thinking' && prev.type === 'thinking' && prev.durationMs === undefined) {
      const joined: ChatEvent = { ...prev, text: prev.text + next.text }
      if (next.durationMs !== undefined) joined.durationMs = next.durationMs
      backlog[backlog.length - 1] = { type: 'event', event: joined }
      return
    }
    if (next.type === 'tool_input' && prev.type === 'tool_input' && next.id === prev.id) {
      backlog[backlog.length - 1] = event
      return
    }
  }
  backlog.push(event)
}

export function createTurnRegistry(): TurnRegistry {
  const turns = new Map<string, ActiveTurn>()

  return {
    isActive: (threadId) => turns.has(threadId),

    start(threadId, run) {
      if (turns.has(threadId)) return false
      const controller = new AbortController()
      const turn: ActiveTurn = {
        controller,
        events: [],
        listeners: new Set(),
        finished: Promise.resolve(),
      }
      const emit = (event: TurnStreamEvent) => {
        bufferEvent(turn.events, event)
        for (const listener of turn.listeners) listener(event)
      }
      turns.set(threadId, turn)
      turn.finished = run(emit, controller.signal)
        .catch((err: unknown) => {
          emit({ type: 'error', error: err instanceof Error ? err.message : String(err) })
        })
        .finally(() => {
          turns.delete(threadId)
        })
      return true
    },

    subscribe(threadId, listener) {
      const turn = turns.get(threadId)
      if (!turn) return null
      turn.listeners.add(listener)
      return {
        backlog: [...turn.events],
        finished: turn.finished,
        unsubscribe: () => {
          turn.listeners.delete(listener)
        },
      }
    },

    cancel(threadId) {
      const turn = turns.get(threadId)
      if (!turn) return false
      turn.controller.abort()
      return true
    },

    async cancelAll() {
      const running = [...turns.values()]
      for (const turn of running) turn.controller.abort()
      await Promise.all(running.map((t) => t.finished))
    },
  }
}
