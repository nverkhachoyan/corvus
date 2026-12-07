import type { ChatEvent } from '@corvus/shared/chat'

/** One stretch of the model's reasoning: deltas with no text or tool call between them. */
export type ThinkingSegment = {
  /** Stable while the segment streams: the index of its first event. */
  key: string
  /** Where it sits in the answer's text; null when unknown (placed first). */
  at: number | null
  /** Position in the turn's events, to order it against explorers at the same offset. */
  seq: number
  text: string
  /** Set once the segment has ended; null while it may still be streaming. */
  durationMs: number | null
}

/**
 * Thinking events as segments. Live deltas join the segment before them until Corvus closes it
 * (a delta carrying `durationMs`) or a tool call follows; stored messages already hold one event
 * per segment.
 */
export function thinkingSegments(events: readonly ChatEvent[]): ThinkingSegment[] {
  const segments: ThinkingSegment[] = []
  let open: ThinkingSegment | null = null
  events.forEach((event, seq) => {
    if (event.type === 'thinking') {
      if (open === null) {
        open = {
          key: `thinking-${seq}`,
          at: typeof event.at === 'number' ? event.at : null,
          seq,
          text: '',
          durationMs: null,
        }
        segments.push(open)
      }
      open.text += event.text
      if (event.durationMs !== undefined) {
        open.durationMs = event.durationMs
        open = null
      }
    } else if (event.type === 'tool_call' || event.type === 'done') {
      open = null
    }
  })
  return segments.filter((s) => s.text.trim().length > 0)
}

/**
 * Adds a live event to a running turn's events: a thinking delta joins the open segment before
 * it, so a long reasoning run is a handful of events rather than hundreds.
 */
export function appendLiveEvent(events: readonly ChatEvent[], event: ChatEvent): ChatEvent[] {
  const last = events[events.length - 1]
  if (event.type === 'thinking' && last?.type === 'thinking' && last.durationMs === undefined) {
    const joined: ChatEvent = { ...last, text: last.text + event.text }
    if (event.durationMs !== undefined) joined.durationMs = event.durationMs
    return [...events.slice(0, -1), joined]
  }
  return [...events, event]
}

/** `0.8s`, `1.2s`, `14s`, `2m 5s`. */
export function formatDuration(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** A tool row's duration, shown only once it's over half a second. */
export function toolDurationLabel(ms: number | undefined): string | null {
  return ms !== undefined && ms >= 500 ? formatDuration(ms) : null
}

/** A whole turn's duration, in whole seconds: `18s`, `1m 12s`. */
export function turnDurationLabel(events: readonly ChatEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event?.type === 'done' && event.durationMs !== undefined) {
      const seconds = Math.max(1, Math.round(event.durationMs / 1000))
      return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    }
  }
  return null
}

/** A finished segment's line: `Thought for 14s`. */
export function thoughtLabel(durationMs: number | null): string {
  if (durationMs === null) return 'Thought'
  const seconds = Math.max(1, Math.round(durationMs / 1000))
  return seconds < 60
    ? `Thought for ${seconds}s`
    : `Thought for ${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** The tool call that never got a result, i.e. the one running when a turn failed or stopped. */
export function unfinishedToolCallId(events: readonly ChatEvent[]): string | null {
  const done = new Set<string>()
  for (const event of events) if (event.type === 'tool_result') done.add(event.id)
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event?.type === 'tool_call' && !done.has(event.id)) return event.id
  }
  return null
}
