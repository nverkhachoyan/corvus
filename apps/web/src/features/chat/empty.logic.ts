import type { SourceDto } from '@corvus/shared/sources'

export type EmptyChat = { heading: string; prompts: readonly string[] }

/**
 * What an empty chat suggests, from what the notebook holds: a repository or folder of the
 * learner's own work, books, uploaded documents, or a mix, and whether they have tagged any
 * passages. Beside the Reader it asks about the section open there.
 */
export function emptyChat(
  sources: readonly Pick<SourceDto, 'kind'>[],
  options: { hasMarks: boolean; inReader: boolean },
): EmptyChat {
  if (options.inReader) {
    return {
      heading: 'Ask about what you’re reading.',
      prompts: [
        'What am I reading right now? Give me a 3-bullet intuition check.',
        'Quiz me quickly on this section',
        options.hasMarks ? 'Go over the passages I tagged' : 'Explain this section simply',
        'Build an interactive explorer for this section',
      ],
    }
  }
  const work = sources.some((s) => s.kind === 'git' || s.kind === 'folder')
  const books = sources.some((s) => s.kind === 'book')
  const files = sources.some((s) => s.kind === 'file')
  const tagged = options.hasMarks ? 'Review my tagged passages' : null

  if (books && !work) {
    return {
      heading: 'Ask about your book, your tagged passages, or ask for an explorer.',
      prompts: [
        'Walk me through Chapter 1',
        "Quiz me on what I've read so far",
        tagged ?? 'Where did I leave off?',
        'Build an interactive explorer for a hard concept',
      ],
    }
  }
  if (files && !work) {
    return {
      heading: 'Ask about your documents.',
      prompts: [
        'Summarize the main ideas',
        'Explain the hardest part simply',
        'Quiz me on these documents',
        'Make flashcards of the key terms',
      ],
    }
  }
  if (books) {
    return {
      heading: 'Ask about your book, your repo, or your latest work.',
      prompts: [
        'Where am I?',
        'What did I do this week?',
        "Quiz me on what I've read so far",
        tagged ?? 'Review my latest code',
      ],
    }
  }
  return {
    heading: 'Ask about your repo, notes, or latest work.',
    prompts: [
      'Where am I?',
      'What did I do this week?',
      'Review my latest code',
      "Quiz me on this week's work",
    ],
  }
}
