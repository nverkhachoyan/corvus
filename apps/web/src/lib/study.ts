import { QUIZ_CONFIDENCE, type QuizConfidence, type QuizQuestion } from '@corvus/shared/artifacts'
import { readStored, writeStored } from './storage.ts'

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

export type QuizRun = {
  order: number[]
  choiceOrders: number[][]
  answers: (number | null)[]
  confidence: (QuizConfidence | null)[]
  /** What was written before the choices, per question; '' when nothing was. */
  typed: string[]
  pos: number
  checked: boolean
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
    confidence: questions.map(() => null),
    typed: questions.map(() => ''),
    pos: 0,
    checked: false,
    practice: options.subset !== undefined,
  }
}

export function isRunComplete(run: QuizRun): boolean {
  return run.checked && run.pos >= run.order.length - 1
}

export type RunScore = {
  correct: number
  total: number
  missed: number[]
}

export function scoreAnswers(
  questions: readonly QuizQuestion[],
  order: readonly number[],
  answers: readonly (number | null)[],
): RunScore {
  const missed = order.filter((qi) => answers[qi] !== questions[qi]?.answer)
  return { correct: order.length - missed.length, total: order.length, missed }
}

export type CardRating = 'known' | 'again'

export type DeckRun = {
  order: number[]
  pos: number
  revealed: boolean
  ratings: (CardRating | null)[]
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

export function againCards(run: DeckRun): number[] {
  return run.order.filter((ci) => run.ratings[ci] === 'again')
}

const RUN_KEY_PREFIX = 'corvus.study.run.'
const SHUFFLE_KEY_PREFIX = 'corvus.study.shuffle.'
const TYPE_ANSWERS_KEY = 'corvus.study.typeAnswers'
const ANSWER_FIRST_KEY = 'corvus.study.answerFirst'
const RATE_CONFIDENCE_KEY = 'corvus.study.rateConfidence'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIndexIn(value: unknown, length: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length
}

function isIndexList(value: unknown, length: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((v) => isIndexIn(v, length)) &&
    new Set(value).size === value.length
  )
}

export function parseQuizRun(value: unknown, questions: readonly QuizQuestion[]): QuizRun | null {
  if (!isRecord(value)) return null
  const { order, choiceOrders, answers, confidence, typed, pos, checked, practice } = value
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
  const sureness = parseConfidence(confidence, picks)
  if (!sureness) return null
  return {
    order,
    choiceOrders: orders,
    answers: picks,
    confidence: sureness,
    typed: parseTyped(typed, questions.length),
    pos,
    checked,
    practice,
  }
}

// Written answers are a convenience: a run saved without them, or with a damaged list, keeps going.
function parseTyped(value: unknown, count: number): string[] {
  if (Array.isArray(value) && value.length === count) {
    return value.map((item) => (typeof item === 'string' ? item : ''))
  }
  return Array.from({ length: count }, () => '')
}

function isConfidence(value: unknown): value is QuizConfidence {
  return QUIZ_CONFIDENCE.some((level) => level === value)
}

// Runs saved before confidence existed have none, so every answer starts unrated.
function parseConfidence(
  value: unknown,
  picks: readonly (number | null)[],
): (QuizConfidence | null)[] | null {
  if (value === undefined) return picks.map(() => null)
  if (!Array.isArray(value) || value.length !== picks.length) return null
  const out: (QuizConfidence | null)[] = []
  for (const item of value) {
    if (item === null) out.push(null)
    else if (isConfidence(item)) out.push(item)
    else return null
  }
  return out
}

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
    // Storage unavailable in private/sandboxed contexts.
  }
}

export function readShufflePref(kind: 'quiz' | 'flashcards'): boolean {
  return readStored(SHUFFLE_KEY_PREFIX + kind) === 'true'
}

export function writeShufflePref(kind: 'quiz' | 'flashcards', on: boolean): void {
  writeStored(SHUFFLE_KEY_PREFIX + kind, on ? 'true' : 'false')
}

export function readTypeAnswersPref(): boolean {
  return readStored(TYPE_ANSWERS_KEY) === 'true'
}

export function writeTypeAnswersPref(on: boolean): void {
  writeStored(TYPE_ANSWERS_KEY, on ? 'true' : 'false')
}

export function readAnswerFirstPref(): boolean {
  return readStored(ANSWER_FIRST_KEY) === 'true'
}

export function writeAnswerFirstPref(on: boolean): void {
  writeStored(ANSWER_FIRST_KEY, on ? 'true' : 'false')
}

export function readRateConfidencePref(): boolean {
  return readStored(RATE_CONFIDENCE_KEY) === 'true'
}

export function writeRateConfidencePref(on: boolean): void {
  writeStored(RATE_CONFIDENCE_KEY, on ? 'true' : 'false')
}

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

export function splitLead(markdown: string): { lead: string; rest: string } {
  const text = markdown.trim()
  const end = /\n\s*\n|\n(?=\s{0,3}(?:```|[-*+]\s|\d+\.\s))/.exec(text)
  const head = end ? text.slice(0, end.index) : text
  const rest = end ? text.slice(end.index).trim() : ''
  const lead = plainSummary(head)
  return lead ? { lead, rest } : { lead: plainSummary(text), rest: text }
}
