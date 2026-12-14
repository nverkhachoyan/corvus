import type { Flashcard, QuizQuestion } from '@corvus/shared/artifacts'

const MAX_LISTED = 12
const MAX_TEXT = 220

export function drillQuestionCount(missed: number): number {
  return Math.min(Math.max(missed * 2, 3), 10)
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT - 1).trimEnd()}…` : flat
}

function citesNote(citations: readonly string[]): string {
  return citations.length > 0 ? ` (cites ${citations.map((ref) => `\`${ref}\``).join(', ')})` : ''
}

function listItems(lines: string[]): string {
  const shown = lines.slice(0, MAX_LISTED).map((line, i) => `${i + 1}. ${line}`)
  const more = lines.length - shown.length
  if (more > 0) shown.push(`…and ${more} more (see my review history).`)
  return shown.join('\n')
}

function request(what: string, title: string, missed: number, angle: string): string {
  const count = drillQuestionCount(missed)
  return (
    `Quiz me on the ${what} I just missed in "${oneLine(title)}": make a new quiz of ${count} questions ` +
    `on the ideas behind them. ${angle} Read the cited passages first and cite them in every question.`
  )
}

export function quizDrillPrompt(
  title: string,
  questions: readonly QuizQuestion[],
  missed: readonly number[],
  answers: readonly (number | null)[],
): string | null {
  const lines = missed.flatMap((qi) => {
    const q = questions[qi]
    if (!q) return []
    const pickedIndex = answers[qi]
    const picked =
      pickedIndex === null || pickedIndex === undefined
        ? "I didn't know"
        : `I picked "${oneLine(q.choices[pickedIndex] ?? '')}"`
    const right = oneLine(q.choices[q.answer] ?? '')
    return [`${oneLine(q.prompt)} ${picked}; the answer is "${right}"${citesNote(q.citations)}.`]
  })
  if (lines.length === 0) return null
  return `${request(
    'questions',
    title,
    lines.length,
    'Come at each idea from a new angle instead of repeating the question, and aim the wrong choices at the mistake I made.',
  )}\n\n${listItems(lines)}`
}

export function deckDrillPrompt(
  title: string,
  cards: readonly Flashcard[],
  missed: readonly number[],
): string | null {
  const lines = missed.flatMap((ci) => {
    const card = cards[ci]
    if (!card) return []
    return [`${oneLine(card.front)} → ${oneLine(card.back)}${citesNote(card.citations)}`]
  })
  if (lines.length === 0) return null
  return `${request(
    'flashcards',
    title,
    lines.length,
    "Test whether I understand and can use each idea, not whether I can repeat the card's answer back.",
  )}\n\n${listItems(lines)}`
}
