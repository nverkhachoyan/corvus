import type { TerminalStatus } from '@corvus/client/turn'
import type { AnswerVersions } from './MessageActions.tsx'

export type TurnEnd = { status: TerminalStatus; error: string | null }

type StructuralProps = { terminal: TurnEnd | null; versions?: AnswerVersions | null }

function turnEndEqual(a: TurnEnd | null, b: TurnEnd | null): boolean {
  if (a === null || b === null) return a === b
  return a.status === b.status && a.error === b.error
}

function versionsEqual(
  a: AnswerVersions | null | undefined,
  b: AnswerVersions | null | undefined,
): boolean {
  if (!a || !b) return (a ?? null) === (b ?? null)
  return a.index === b.index && a.count === b.count && a.onSelect === b.onSelect
}

// The chat rebuilds `terminal` and `versions` on every streamed delta; compare those by value so
// earlier answers skip re-rendering (and re-parsing their markdown) while the live one streams.
export function answerCardPropsEqual<P extends StructuralProps>(prev: P, next: P): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)])
  for (const key of keys) {
    if (key === 'terminal') {
      if (!turnEndEqual(prev.terminal, next.terminal)) return false
    } else if (key === 'versions') {
      if (!versionsEqual(prev.versions, next.versions)) return false
    } else if (!Object.is(Reflect.get(prev, key), Reflect.get(next, key))) {
      return false
    }
  }
  return true
}

export type RowHandlers = {
  regenerate: (prompt: string) => void
  retry: () => void
  pick: (index: number) => void
}

export type RowActions = {
  regenerate: (key: string, prompt: string) => void
  retry: (key: string) => void
  pick: (key: string, index: number) => void
}

// Hands each answer row the same handler functions on every render; they call whatever `current()`
// returns at click time, so a memoized row never runs a stale callback.
export function createRowHandlers(current: () => RowActions): (key: string) => RowHandlers {
  const byKey = new Map<string, RowHandlers>()
  return (key) => {
    let handlers = byKey.get(key)
    if (!handlers) {
      handlers = {
        regenerate: (prompt) => current().regenerate(key, prompt),
        retry: () => current().retry(key),
        pick: (index) => current().pick(key, index),
      }
      byKey.set(key, handlers)
    }
    return handlers
  }
}
