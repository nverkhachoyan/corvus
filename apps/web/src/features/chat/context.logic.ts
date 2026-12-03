import type { ChatContext } from '../../state/draft.ts'

/** Adds passages to the composer's, skipping one already there. */
export function mergeContext(
  current: readonly ChatContext[],
  added: readonly ChatContext[],
): ChatContext[] {
  const out = [...current]
  for (const c of added) {
    if (!out.some((o) => o.ref === c.ref && o.quote === c.quote)) out.push(c)
  }
  return out
}

/**
 * The message a question with passages becomes: each passage's ref (so the agent can read it)
 * and quote, then the question.
 */
export function contextPrompt(context: readonly ChatContext[], text: string): string {
  if (context.length === 0) return text
  const parts = context.map((c) => {
    const head = `About \`${c.ref}\` (${c.label}):`
    return c.quote ? `${head}\n> ${c.quote.replace(/\s*\n\s*/g, ' ')}` : head
  })
  return `${parts.join('\n\n')}\n\n${text}`
}

const PASSAGE_RE = /^About `([^`\n]+)` \(([^\n]*)\):(?:\n> ([^\n]*))?$/

/**
 * A sent message read back into its passages and question, the inverse of `contextPrompt`,
 * so the bubble can show the passages as chips. A message without passages is all question.
 */
export function splitContextPrompt(content: string): { context: ChatContext[]; text: string } {
  const parts = content.split('\n\n')
  const context: ChatContext[] = []
  let at = 0
  for (; at < parts.length; at++) {
    const m = PASSAGE_RE.exec(parts[at] ?? '')
    if (!m?.[1]) break
    context.push({ ref: m[1], label: m[2] ?? '', quote: m[3] ?? null })
  }
  if (context.length === 0 || at === parts.length) return { context: [], text: content }
  return { context, text: parts.slice(at).join('\n\n') }
}
