import type { Flashcard } from '@corvus/shared/artifacts'

const MAX_SIDE = 600
const MAX_TYPED = 1500

export type CompareRatings = 'spaced' | 'pass'

function clipped(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}

function indented(text: string): string {
  return text.replace(/\n/g, '\n  ')
}

export function comparePrompt({
  deckTitle,
  deckId,
  cardIndex,
  card,
  typed,
  ratings,
}: {
  deckTitle: string
  deckId: string
  cardIndex: number
  card: Flashcard
  typed: string
  ratings: CompareRatings
}): string {
  const rateWith =
    ratings === 'spaced' ? 'Again, Hard, Good or Easy' : 'Again or Got it (I knew it)'
  return [
    'Check my answer to this flashcard before I rate it.',
    '',
    `Deck "${clipped(deckTitle, 200)}" (id \`${deckId}\`), card ${cardIndex + 1}`,
    `Front: ${indented(clipped(card.front, MAX_SIDE))}`,
    `My answer: ${indented(clipped(typed, MAX_TYPED))}`,
    `Back: ${indented(clipped(card.back, MAX_SIDE))}`,
    '',
    'Say briefly what I got right and what I missed or got wrong; a different wording of the same idea counts as right. ' +
      `Then say which rating fits (${rateWith}).`,
  ].join('\n')
}

export function hasTyped(typed: string): boolean {
  return typed.trim().length > 0
}
