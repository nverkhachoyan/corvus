export type Span = { text: string; code: boolean; start: number }

/** Splits text into plain runs and `backticked` code spans, each with its offset as a key. */
export function codeSpans(text: string): Span[] {
  const spans: Span[] = []
  let start = 0
  for (const part of text.split(/(`[^`]+`)/g)) {
    if (part !== '') {
      const code = part.length > 1 && part.startsWith('`') && part.endsWith('`')
      spans.push({ text: code ? part.slice(1, -1) : part, code, start })
    }
    start += part.length
  }
  return spans
}
