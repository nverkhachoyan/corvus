import type { Flashcard, QuizQuestion } from '@corvus/shared/artifacts'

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

export function quizComparePrompt({
  quizTitle,
  quizId,
  questionIndex,
  question,
  typed,
  picked,
}: {
  quizTitle: string
  quizId: string
  questionIndex: number
  question: QuizQuestion
  typed: string
  picked: number | null
}): string {
  const pickedText = picked === null ? undefined : question.choices[picked]
  return [
    'Check the answer I wrote from memory before I saw the choices.',
    '',
    `Quiz "${clipped(quizTitle, 200)}" (id \`${quizId}\`), question ${questionIndex + 1}`,
    `Question: ${indented(clipped(question.prompt, MAX_SIDE))}`,
    `My answer: ${indented(clipped(typed, MAX_TYPED))}`,
    pickedText === undefined
      ? "Then I picked: nothing (I said I didn't know)"
      : `Then I picked: ${indented(clipped(pickedText, MAX_SIDE))}`,
    `Correct answer: ${indented(clipped(question.choices[question.answer] ?? '', MAX_SIDE))}`,
    '',
    'Judge my written answer on its own, not my pick; a different wording of the same idea counts as right. ' +
      'Say briefly what it got right and what it missed or got wrong, and whether I knew this or only recognized it among the choices.',
  ].join('\n')
}

export function hasTyped(typed: string): boolean {
  return typed.trim().length > 0
}
