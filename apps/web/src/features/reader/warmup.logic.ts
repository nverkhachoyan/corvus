import type { SectionWarmupDto } from '@corvus/shared/books'

/** The chat message asking for warm-up questions; the section travels as a context chip. */
export const WARMUP_PROMPT =
  "Warm-up questions. I haven't read this section yet. Ask me a few questions it answers so I can guess at them before I read, without answers or hints."

/** The chat message for checking warm-up guesses once the section has been read. */
export function warmupReviewPrompt(questions: readonly string[]): string {
  return [
    "Warm-up review. I've read the section now. Answer each warm-up question from it, citing the paragraph, next to my guess from this chat if I gave one, and say what my guesses got right or wrong.",
    questions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
  ].join('\n\n')
}

/**
 * Whether to offer a warm-up above a section: only the first time it is opened, before a
 * warm-up for it exists. `openedBefore` is null while reading progress is still loading.
 */
export function offerWarmup(
  openedBefore: boolean | null,
  warmup: SectionWarmupDto | undefined,
): boolean {
  return openedBefore === false && warmup === undefined
}
