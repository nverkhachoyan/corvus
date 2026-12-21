import type { ChatEvent, TurnStreamEvent } from '@corvus/shared/chat'

type Listener = (event: TurnStreamEvent) => void

type ActiveTurn = {
  controller: AbortController
  events: TurnStreamEvent[]
  listeners: Set<Listener>
  finished: Promise<void>
}

type TurnSubscription = {
  backlog: TurnStreamEvent[]
  finished: Promise<void>
  unsubscribe: () => void
}

// Tracks turns that outlive the starting HTTP stream; closing a client only detaches.
export type TurnRegistry = {
  isActive(threadId: string): boolean
  activeCount(): number
  start(
    threadId: string,
    run: (emit: (event: TurnStreamEvent) => void, signal: AbortSignal) => Promise<void>,
  ): boolean
  subscribe(threadId: string, listener: Listener): TurnSubscription | null
  cancel(threadId: string): boolean
  // Aborts the turn and waits for it to end, at most `timeoutMs`; resolves false when it didn't end in time.
  stop(threadId: string, timeoutMs?: number): Promise<boolean>
  cancelAll(): Promise<void>
}

// Coalesces streamed text/thinking chunks and tool_input progress for compact late-reattach replay.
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

const STOP_TIMEOUT_MS = 10_000

export function createTurnRegistry(): TurnRegistry {
  const turns = new Map<string, ActiveTurn>()

  return {
    isActive: (threadId) => turns.has(threadId),
    activeCount: () => turns.size,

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

    async stop(threadId, timeoutMs = STOP_TIMEOUT_MS) {
      const turn = turns.get(threadId)
      if (!turn) return true
      turn.controller.abort()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timedOut = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
      })
      try {
        return await Promise.race([turn.finished.then(() => true), timedOut])
      } finally {
        clearTimeout(timer)
      }
    },

    async cancelAll() {
      const running = [...turns.values()]
      for (const turn of running) turn.controller.abort()
      await Promise.all(running.map((t) => t.finished))
    },
  }
}
