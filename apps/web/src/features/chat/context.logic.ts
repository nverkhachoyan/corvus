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
