export type ComposerTriggerKind = 'slash' | 'mention' | 'tag'

type ComposerTrigger = {
  kind: ComposerTriggerKind
  query: string
  start: number
  end: number
}

const TRIGGER_PRECEDE_RE = /[\s(["']/
const SLASH_TOKEN_RE = /^[ \t]*\/([a-z0-9-]*)$/i
const MENTION_TOKEN_RE = /(?:^|[\s(["'])@([^\s]*)$/
const TAG_TOKEN_RE = /(?:^|[\s(["'])#([a-zA-Z0-9_-]*)$/

// `/` matches only at line start (avoids paths/URLs); `@`/`#` require whitespace or opening punctuation (avoids emails and headings).
export function detectComposerTrigger(text: string, cursor: number): ComposerTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, safeCursor)

  const slashMatch = SLASH_TOKEN_RE.exec(before)
  if (slashMatch) {
    const query = slashMatch[1] ?? ''
    const start = before.lastIndexOf('/')
    return { kind: 'slash', query, start, end: safeCursor }
  }

  const mentionMatch = MENTION_TOKEN_RE.exec(before)
  if (mentionMatch) {
    const query = mentionMatch[1] ?? ''
    const start = safeCursor - query.length - 1
    if (start === 0 || TRIGGER_PRECEDE_RE.test(before[start - 1] ?? '')) {
      return { kind: 'mention', query, start, end: safeCursor }
    }
  }

  const tagMatch = TAG_TOKEN_RE.exec(before)
  if (tagMatch) {
    const query = tagMatch[1] ?? ''
    const start = safeCursor - query.length - 1
    if (start === 0 || TRIGGER_PRECEDE_RE.test(before[start - 1] ?? '')) {
      return { kind: 'tag', query, start, end: safeCursor }
    }
  }

  return null
}

export function isStandaloneTrigger(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start)
  const after = text.slice(end)
  return before.trim().length === 0 && after.trim().length === 0
}

export function replaceTriggerText(
  text: string,
  start: number,
  end: number,
  replacement: string,
): { text: string; cursor: number } {
  const next = `${text.slice(0, start)}${replacement}${text.slice(end)}`
  return { text: next, cursor: start + replacement.length }
}
