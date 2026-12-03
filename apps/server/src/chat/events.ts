import type { ChatEvent } from '../providers/types.ts'

/** A stored thinking segment is cut here so a long reasoning run can't bloat `events_json`. */
export const MAX_THINKING_CHARS = 20_000
export const THINKING_CUT_MARKER = '\n\n… (the rest of this reasoning was not kept)'

/**
 * What Corvus adds to a provider's events as they pass through a turn: where in the answer a tool
 * call or thinking segment sat (`at`), when a tool call started and how long it took, and how long
 * each thinking segment lasted. A segment ends at the next text, tool call or `done`; Corvus then
 * sends an empty `thinking` delta carrying its `durationMs` ahead of that event.
 */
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

/**
 * The events an assistant message keeps: tool calls and results, thinking merged into segments
 * (deltas with no text or tool call between them become one, capped at MAX_THINKING_CHARS), and
 * the turn's `done` for its duration. Text, progress and session events are not kept.
 */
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
