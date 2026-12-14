import type { ChatEvent } from '@corvus/shared/chat'

// Caps stored thinking length so long reasoning runs cannot bloat `events_json`.
export const MAX_THINKING_CHARS = 20_000
export const THINKING_CUT_MARKER = '\n\n… (the rest of this reasoning was not kept)'
export const MAX_STORED_ERROR_CHARS = 1_000

// Stamps text offsets (`at`) and durations; closes thinking segments with an empty `thinking` delta.
export function createEventStamper(now: () => number = Date.now) {
  const toolStarts = new Map<string, number>()
  let segment: { at: number; startedAt: number } | null = null

  return function stamp(raw: ChatEvent, textLength: number): ChatEvent[] {
    if (raw.type === 'thinking') {
      if (raw.text.length === 0) return []
      if (segment === null) segment = { at: textLength, startedAt: now() }
      return [{ type: 'thinking', text: raw.text, at: segment.at }]
    }
    const out: ChatEvent[] = []
    if (
      segment !== null &&
      (raw.type === 'text' || raw.type === 'tool_call' || raw.type === 'done')
    ) {
      out.push({
        type: 'thinking',
        text: '',
        at: segment.at,
        durationMs: Math.max(0, now() - segment.startedAt),
      })
      segment = null
    }
    if (raw.type === 'tool_call') {
      const startedAt = now()
      if (!toolStarts.has(raw.id)) toolStarts.set(raw.id, startedAt)
      out.push({ ...raw, at: textLength, startedAt })
    } else if (raw.type === 'tool_result') {
      const startedAt = toolStarts.get(raw.id)
      out.push(
        startedAt === undefined ? raw : { ...raw, durationMs: Math.max(0, now() - startedAt) },
      )
    } else {
      out.push(raw)
    }
    return out
  }
}

// Persists tool calls/results, merged capped thinking segments, and `done` with a capped error (drops text/progress/session).
export function storedEvents(events: readonly ChatEvent[]): ChatEvent[] {
  const out: ChatEvent[] = []
  let open: Extract<ChatEvent, { type: 'thinking' }> | null = null
  for (const event of events) {
    if (event.type === 'thinking') {
      if (open === null) {
        open = { type: 'thinking', text: event.text }
        if (event.at !== undefined) open.at = event.at
        out.push(open)
      } else if (open.text.length <= MAX_THINKING_CHARS) {
        open.text += event.text
      }
      if (event.durationMs !== undefined) open.durationMs = event.durationMs
      continue
    }
    if (event.type === 'text' || event.type === 'tool_call' || event.type === 'done') open = null
    if (event.type === 'tool_call' || event.type === 'tool_result') out.push(event)
    else if (event.type === 'done') {
      const done: ChatEvent = { type: 'done', status: event.status }
      if (event.status !== 'completed' && event.error) done.error = storedError(event.error)
      if (event.durationMs !== undefined) done.durationMs = event.durationMs
      out.push(done)
    }
  }
  for (const event of out) {
    if (event.type === 'thinking' && event.text.length > MAX_THINKING_CHARS) {
      event.text = event.text.slice(0, MAX_THINKING_CHARS) + THINKING_CUT_MARKER
    }
  }
  return out.filter((event) => event.type !== 'thinking' || event.text.trim().length > 0)
}

function storedError(error: string): string {
  return error.length > MAX_STORED_ERROR_CHARS
    ? `${error.slice(0, MAX_STORED_ERROR_CHARS)}…`
    : error
}
