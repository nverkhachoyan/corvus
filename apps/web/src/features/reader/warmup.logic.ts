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

/** The chat message asking for a warm-up on a whole chapter; every section travels as a chip. */
export const CHAPTER_WARMUP_PROMPT =
  "Chapter warm-up questions. I haven't read this chapter yet. Ask me a question for each section with a central idea so I can guess at them before I read, without answers or hints."

/** The check after reading a chapter: each warm-up's questions under its section's title. */
export function chapterWarmupReviewPrompt(
  sections: readonly { title: string; questions: readonly string[] }[],
): string {
  if (sections.length === 1 && sections[0]) return warmupReviewPrompt(sections[0].questions)
  let n = 0
  return [
    "Warm-up review. I've read the chapter now. Answer each warm-up question from its section, citing the paragraph, next to my guess from this chat if I gave one, and say what my guesses got right or wrong.",
    ...sections.map((s) => [s.title, ...s.questions.map((q) => `${++n}. ${q}`)].join('\n')),
  ].join('\n\n')
}

/** Whether to offer a chapter warm-up: on a first look at a chapter with no section opened and no warm-ups. */
export function offerChapterWarmup(openedBefore: boolean | null, warmupCount: number): boolean {
  return openedBefore === false && warmupCount === 0
}
