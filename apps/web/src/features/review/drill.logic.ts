import type {
  DueFlashcardDto,
  Flashcard,
  QuizConfidence,
  QuizQuestion,
} from '@corvus/shared/artifacts'

const MAX_LISTED = 12
const MAX_TEXT = 220

export function drillQuestionCount(missed: number): number {
  return Math.min(Math.max(missed * 2, 3), 10)
}

const MAX_CARD_SIDE = 600

function oneLine(text: string, max = MAX_TEXT): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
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

function quoted(title: string): string {
  return `"${oneLine(title)}"`
}

function request(what: string, where: string, missed: number, angle: string): string {
  const count = drillQuestionCount(missed)
  return (
    `Quiz me on the ${what} in ${where}: make a new quiz of ${count} questions ` +
    `on the ideas behind them. ${angle} Read the cited passages first and cite them in every question.`
  )
}

export function quizDrillPrompt(
  title: string,
  questions: readonly QuizQuestion[],
  missed: readonly number[],
  answers: readonly (number | null)[],
  confidence: readonly (QuizConfidence | null)[] = [],
  guessed: readonly number[] = [],
  typed: readonly (string | null)[] = [],
): string | null {
  const line = (qi: number) => {
    const q = questions[qi]
    if (!q) return []
    const pickedIndex = answers[qi]
    const right = oneLine(q.choices[q.answer] ?? '')
    const text = typed[qi]
    const wrote = text ? ` I first wrote "${oneLine(text)}", then` : ''
    if (guessed.includes(qi)) {
      return [
        `${oneLine(q.prompt)}${wrote} I guessed "${right}" and got it right by luck${citesNote(q.citations)}.`,
      ]
    }
    const sure = confidence[qi] === 'sure' ? ' and was sure of it' : ''
    const picked =
      pickedIndex === null || pickedIndex === undefined
        ? `${wrote ? `${wrote} said` : ''} I didn't know`
        : `${wrote || ' I'} picked "${oneLine(q.choices[pickedIndex] ?? '')}"${sure}`
    return [`${oneLine(q.prompt)}${picked}; the answer is "${right}"${citesNote(q.citations)}.`]
  }
  const lines = [...missed, ...guessed.filter((qi) => !missed.includes(qi))].flatMap(line)
  if (lines.length === 0) return null
  const what =
    guessed.length > 0 ? 'questions I just missed or only guessed right' : 'questions I just missed'
  const sureNote = missed.some((qi) => confidence[qi] === 'sure')
    ? ' Where I was sure of a wrong pick, find the belief behind it first.'
    : ''
  const wroteNote = [...missed, ...guessed].some((qi) => typed[qi])
    ? ' Where I wrote an answer first, start from what I wrote: say what it gets right and where it goes wrong.'
    : ''
  return `${request(
    what,
    quoted(title),
    lines.length,
    `Come at each idea from a new angle instead of repeating the question, and aim the wrong choices at the mistake I made.${sureNote}${wroteNote}`,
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
    'flashcards I just missed',
    quoted(title),
    lines.length,
    "Test whether I understand and can use each idea, not whether I can repeat the card's answer back.",
  )}\n\n${listItems(lines)}`
}

function lapseNote(lapses: number): string | null {
  if (lapses <= 0) return null
  return lapses === 1 ? 'forgotten once before' : `forgotten ${lapses} times before`
}

export function dueDrillPrompt(missed: readonly DueFlashcardDto[]): string | null {
  if (missed.length === 0) return null
  const decks = [...new Set(missed.map((item) => item.deckTitle))]
  const oneDeck = decks.length === 1 ? decks[0] : undefined
  const lines = missed.map((item) => {
    const notes = [
      oneDeck === undefined ? quoted(item.deckTitle) : null,
      lapseNote(item.schedule.lapses),
    ].filter((n): n is string => n !== null)
    const meta = notes.length > 0 ? ` [${notes.join(', ')}]` : ''
    return `${oneLine(item.card.front)} → ${oneLine(item.card.back)}${meta}${citesNote(item.card.citations)}`
  })
  const where =
    oneDeck === undefined ? `my daily review across ${decks.length} decks` : quoted(oneDeck)
  return `${request(
    'flashcards I just missed',
    where,
    lines.length,
    "Test whether I understand and can use each idea, not whether I can repeat the card's answer back. " +
      'Spend more questions on the cards I have forgotten most often.',
  )}\n\n${listItems(lines)}`
}

export function reworkPrompt(item: DueFlashcardDto): string {
  const forgotten = item.schedule.lapses === 1 ? 'once' : `${item.schedule.lapses} times`
  const cites =
    item.card.citations.length > 0
      ? [`Cites: ${item.card.citations.map((ref) => `\`${ref}\``).join(', ')}`]
      : []
  return [
    `Rework this flashcard. I keep forgetting it (forgotten ${forgotten}).`,
    '',
    `Deck ${quoted(item.deckTitle)} (id \`${item.artifactId}\`), card ${item.cardIndex + 1}`,
    `Front: ${oneLine(item.card.front, MAX_CARD_SIDE)}`,
    `Back: ${oneLine(item.card.back, MAX_CARD_SIDE)}`,
    ...cites,
    '',
    'Help me work out why it does not stick and propose a better card. Save it once I agree.',
  ].join('\n')
}
