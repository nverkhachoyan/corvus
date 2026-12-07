import type { QuizQuestion } from '@corvus/shared/artifacts'
import { readStored, writeStored } from './storage.ts'

/** Returns a Fisher-Yates shuffled permutation of `0..length-1`. */
export function shuffleIndices(length: number, rng: () => number = Math.random): number[] {
  const arr = Array.from({ length }, (_, i) => i)
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    const other = arr[j]
    if (tmp !== undefined && other !== undefined) {
      arr[i] = other
      arr[j] = tmp
    }
  }
  return arr
}

/**
 * Builds the display-order choice index lists for a quiz. Each entry maps
 * displayed position -> canonical choice index in `question.choices`.
 */
export function buildChoiceOrders(
  questions: readonly QuizQuestion[],
  shuffle: boolean,
  rng: () => number = Math.random,
): number[][] {
  return questions.map((q) =>
    shuffle
      ? shuffleIndices(q.choices.length, rng)
      : Array.from({ length: q.choices.length }, (_, i) => i),
  )
}

/** Canonical indices of questions answered incorrectly or skipped. */
export function missedQuestionIndices(
  questions: readonly QuizQuestion[],
  answers: readonly (number | null)[],
): number[] {
  const missed: number[] = []
  questions.forEach((q, idx) => {
    if (answers[idx] !== q.answer) missed.push(idx)
  })
  return missed
}

/* Quiz runs: one question at a time, checked as you go. */

/** A quiz in progress. Question and choice indices are canonical (as stored). */
export type QuizRun = {
  /** Canonical question indices in play order: all of them, or the missed ones. */
  order: number[]
  /** Display order of each question's choices, by canonical question index. */
  choiceOrders: number[][]
  /** Chosen choice per canonical question; null when skipped or not reached yet. */
  answers: (number | null)[]
  /** Position in `order` of the current question. */
  pos: number
  /** Whether the current question was checked, so its answer is showing. */
  checked: boolean
  /** A practice round on missed questions: graded here, not saved as an attempt. */
  practice: boolean
}

export function startQuizRun(
  questions: readonly QuizQuestion[],
  options: { subset?: readonly number[]; shuffle: boolean; rng?: () => number },
): QuizRun {
  const order = options.subset ? [...options.subset] : questions.map((_, i) => i)
  return {
    order,
    choiceOrders: buildChoiceOrders(questions, options.shuffle, options.rng),
    answers: questions.map(() => null),
    pos: 0,
    checked: false,
    practice: options.subset !== undefined,
  }
}

/** Whether every question in the run has been checked. */
export function isRunComplete(run: QuizRun): boolean {
  return run.checked && run.pos >= run.order.length - 1
}

export type RunScore = {
  correct: number
  total: number
  /** Canonical indices of the run's questions answered wrong or skipped. */
  missed: number[]
}

/** Score over the questions in `order` only. */
export function scoreAnswers(
  questions: readonly QuizQuestion[],
  order: readonly number[],
  answers: readonly (number | null)[],
): RunScore {
  const missed = order.filter((qi) => answers[qi] !== questions[qi]?.answer)
  return { correct: order.length - missed.length, total: order.length, missed }
}

/* Flashcard runs: one card at a time, rated as you go. */

export type CardRating = 'known' | 'again'

export type DeckRun = {
  /** Canonical card indices in play order. */
  order: number[]
  /** Position in `order` of the current card. */
  pos: number
  /** Whether the current card's answer is showing. */
  revealed: boolean
  /** Rating per canonical card index; null until rated in this run. */
  ratings: (CardRating | null)[]
  /** Every card in `order` has been rated. */
  done: boolean
}

export function startDeckRun(
  cardCount: number,
  options: { subset?: readonly number[]; shuffle: boolean; rng?: () => number },
): DeckRun {
  const base = options.subset ? [...options.subset] : Array.from({ length: cardCount }, (_, i) => i)
  const order = options.shuffle
    ? shuffleIndices(base.length, options.rng).flatMap((i) => {
        const ci = base[i]
        return ci === undefined ? [] : [ci]
      })
    : base
  return {
    order,
    pos: 0,
    revealed: false,
    ratings: Array.from({ length: cardCount }, () => null),
    done: false,
  }
}

/** Rates the current card and moves on; the run is done after the last card. */
export function rateCurrentCard(run: DeckRun, rating: CardRating): DeckRun {
  const ci = run.order[run.pos]
  if (ci === undefined || run.done) return run
  const ratings = run.ratings.map((r, i) => (i === ci ? rating : r))
  const last = run.pos >= run.order.length - 1
  return {
    ...run,
    ratings,
    pos: last ? run.pos : run.pos + 1,
    revealed: false,
    done: last,
  }
}

/** Canonical indices of cards in the run rated "again", in play order. */
export function againCards(run: DeckRun): number[] {
  return run.order.filter((ci) => run.ratings[ci] === 'again')
}

/* Saving runs, so a reload or a phone killing the tab doesn't lose your place. */

const RUN_KEY_PREFIX = 'corvus.study.run.'
const SHUFFLE_KEY_PREFIX = 'corvus.study.shuffle.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIndexIn(value: unknown, length: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length
}

/** A list of distinct indices into `0..length-1`. */
function isIndexList(value: unknown, length: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((v) => isIndexIn(v, length)) &&
    new Set(value).size === value.length
  )
}

/** A saved quiz run, if it is well formed for these questions. */
export function parseQuizRun(value: unknown, questions: readonly QuizQuestion[]): QuizRun | null {
  if (!isRecord(value)) return null
  const { order, choiceOrders, answers, pos, checked, practice } = value
  if (!isIndexList(order, questions.length) || order.length === 0) return null
  if (!isIndexIn(pos, order.length)) return null
  if (typeof checked !== 'boolean' || typeof practice !== 'boolean') return null
  if (!Array.isArray(choiceOrders) || choiceOrders.length !== questions.length) return null
  const orders: number[][] = []
  for (const [qi, q] of questions.entries()) {
    const list: unknown = choiceOrders[qi]
    if (!isIndexList(list, q.choices.length) || list.length !== q.choices.length) return null
    orders.push(list)
  }
  if (!Array.isArray(answers) || answers.length !== questions.length) return null
  const picks: (number | null)[] = []
  for (const [qi, q] of questions.entries()) {
    const a: unknown = answers[qi]
    if (a === null) picks.push(null)
    else if (isIndexIn(a, q.choices.length)) picks.push(a)
    else return null
  }
  return { order, choiceOrders: orders, answers: picks, pos, checked, practice }
}

/** A saved deck run, if it is well formed for a deck of `cardCount` cards. */
export function parseDeckRun(value: unknown, cardCount: number): DeckRun | null {
  if (!isRecord(value)) return null
  const { order, pos, revealed, ratings, done } = value
  if (!isIndexList(order, cardCount) || order.length === 0) return null
  if (!isIndexIn(pos, order.length)) return null
  if (typeof revealed !== 'boolean' || typeof done !== 'boolean') return null
  if (!Array.isArray(ratings) || ratings.length !== cardCount) return null
  const parsed: (CardRating | null)[] = []
  for (const r of ratings) {
    if (r === null || r === 'known' || r === 'again') parsed.push(r)
    else return null
  }
  return { order, pos, revealed, ratings: parsed, done }
}

/** Reads a saved run for an artifact; `parse` rejects anything malformed. */
export function loadRun<T>(artifactId: string, parse: (value: unknown) => T | null): T | null {
  const raw = readStored(RUN_KEY_PREFIX + artifactId)
  if (!raw) return null
  try {
    return parse(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveRun(artifactId: string, run: QuizRun | DeckRun): void {
  writeStored(RUN_KEY_PREFIX + artifactId, JSON.stringify(run))
}

export function clearRun(artifactId: string): void {
  try {
    window.localStorage.removeItem(RUN_KEY_PREFIX + artifactId)
  } catch {
    // Storage unavailable: nothing was saved either.
  }
}

/** The remembered shuffle choice for quizzes (answer order) or decks (card order). */
export function readShufflePref(kind: 'quiz' | 'flashcards'): boolean {
  return readStored(SHUFFLE_KEY_PREFIX + kind) === 'true'
}

export function writeShufflePref(kind: 'quiz' | 'flashcards', on: boolean): void {
  writeStored(SHUFFLE_KEY_PREFIX + kind, on ? 'true' : 'false')
}

/* Text helpers for the results review. */

/** A Markdown prompt as one line of plain text: code blocks dropped, inline marks removed. */
export function plainSummary(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|\s)\*(\S(?:.*?\S)?)\*(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Splits Markdown into its opening paragraph, as plain text for a one-line
 * summary, and the blocks after it (code, lists) that the summary can't show.
 */
export function splitLead(markdown: string): { lead: string; rest: string } {
  const text = markdown.trim()
  // The lead ends at a blank line or where a code fence or list starts.
  const end = /\n\s*\n|\n(?=\s{0,3}(?:```|[-*+]\s|\d+\.\s))/.exec(text)
  const head = end ? text.slice(0, end.index) : text
  const rest = end ? text.slice(end.index).trim() : ''
  const lead = plainSummary(head)
  return lead ? { lead, rest } : { lead: plainSummary(text), rest: text }
}
