import { createInterface } from 'node:readline'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { type DueFlashcardDto, FSRS_RATINGS, type FsrsRating } from '@corvus/shared/artifacts'
import { getNotebookDueQueue, reviewFlashcard } from '../artifacts/fsrs.ts'
import { addAttempt, getArtifact, listArtifacts } from '../artifacts/store.ts'
import { type CliIo, errorMessage, type NotebookResolver } from './args.ts'

type LineReader = { next: () => Promise<string | null>; close: () => void }

function openLines(io: CliIo): LineReader {
  if (io.input) {
    const lines = io.input[Symbol.asyncIterator]()
    return {
      next: async () => {
        const { value, done } = await lines.next()
        return done ? null : value
      },
      close: () => undefined,
    }
  }
  const rl = createInterface({ input: process.stdin, terminal: false })
  const lines = rl[Symbol.asyncIterator]()
  return {
    next: async () => {
      const { value, done } = await lines.next()
      return done ? null : value
    },
    close: () => rl.close(),
  }
}

const RATING_LABELS: Record<FsrsRating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
}

function formatInterval(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 31) return `${days}d`
  const months = Math.round(days / 30)
  if (months < 12) return `${months}mo`
  return `${Math.round(days / 365)}y`
}

function isStop(line: string | null): boolean {
  return line === null || line.trim().toLowerCase() === 'q'
}

function ratingPrompt(item: DueFlashcardDto): string {
  const options = FSRS_RATINGS.map(
    (rating, i) =>
      `${i + 1} ${RATING_LABELS[rating]} (${formatInterval(item.previews[rating].intervalMs)})`,
  )
  return `${options.join('  ')}  q stop`
}

async function readRating(lines: LineReader, io: CliIo): Promise<FsrsRating | null> {
  while (true) {
    const line = await lines.next()
    if (isStop(line)) return null
    const rating = FSRS_RATINGS[Number(line?.trim()) - 1]
    if (rating) return rating
    io.out('Type 1, 2, 3 or 4, or q to stop.')
  }
}

function listDecks(db: DatabaseSync, notebookId: string, io: CliIo): void {
  const decks = listArtifacts(db, notebookId).filter((a) => a.kind === 'flashcards')
  if (decks.length === 0) {
    io.out('No flashcard decks in this notebook.')
    return
  }
  const due = getNotebookDueQueue(db, notebookId)
  for (const deck of decks) {
    const count = due.items.filter((item) => item.artifactId === deck.id).length
    io.out(`${deck.id}  ${deck.title}  (${deck.itemCount} cards, ${count} due)`)
  }
}

function nothingDue(nextDueAt: string | null, now: Date): string {
  if (nextDueAt === null) return 'Nothing is due.'
  return `Nothing is due. The next card is due in ${formatInterval(Date.parse(nextDueAt) - now.getTime())}.`
}

export async function runCards(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  let positionals: string[]
  try {
    positionals = parseArgs({ args, allowPositionals: true, options: {} }).positionals
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  if (positionals.length > 1) {
    io.err('Usage: corvus cards [<deck>]')
    return 2
  }
  const notebookId = notebook()
  if (!notebookId) return 1

  const deckId = positionals[0]
  if (deckId !== undefined) {
    const deck = getArtifact(db, deckId)
    if (deck?.kind !== 'flashcards' || deck.notebookId !== notebookId) {
      io.err(`No flashcard deck ${deckId} in this notebook. Decks:`)
      listDecks(db, notebookId, io)
      return 1
    }
  }

  const start = new Date()
  const queue = getNotebookDueQueue(db, notebookId, start, { artifactId: deckId })
  if (queue.totalCards === 0) {
    io.out('No flashcard decks in this notebook.')
    return 0
  }
  if (queue.items.length === 0) {
    io.out(nothingDue(queue.nextDueAt, start))
    return 0
  }

  const pending: DueFlashcardDto[] = [...queue.items]
  const counts: Record<FsrsRating, number> = { again: 0, hard: 0, good: 0, easy: 0 }
  const lines = openLines(io)
  let reviewed = 0
  try {
    io.out(`${pending.length} due. Enter shows the answer; q stops.`)
    while (pending.length > 0) {
      const item = pending.shift()
      if (!item) break
      io.out('')
      io.out(`[${item.deckTitle}]  ${pending.length} left after this`)
      io.out(item.card.front)
      if (isStop(await lines.next())) break
      io.out('---')
      io.out(item.card.back)
      io.out(ratingPrompt(item))
      const rating = await readRating(lines, io)
      if (rating === null) break
      const result = reviewFlashcard(db, item.artifactId, item.cardIndex, rating)
      reviewed += 1
      counts[rating] += 1
      if (rating === 'again') pending.push({ ...item, previews: result.previews })
    }
  } finally {
    lines.close()
  }

  io.out('')
  if (reviewed === 0) {
    io.out('Stopped. Nothing was rated.')
    return 0
  }
  const tally = FSRS_RATINGS.filter((r) => counts[r] > 0)
    .map((r) => `${counts[r]} ${RATING_LABELS[r]}`)
    .join(', ')
  io.out(`Rated ${reviewed} ${reviewed === 1 ? 'card' : 'cards'}: ${tally}.`)
  return 0
}

function listQuizzes(db: DatabaseSync, notebookId: string, io: CliIo): void {
  const quizzes = listArtifacts(db, notebookId).filter((a) => a.kind === 'quiz')
  if (quizzes.length === 0) {
    io.out('No quizzes in this notebook.')
    return
  }
  for (const quiz of quizzes) {
    const last = quiz.lastScore === null ? '' : `, last ${Math.round(quiz.lastScore * 100)}%`
    io.out(`${quiz.id}  ${quiz.title}  (${quiz.itemCount} questions${last})`)
  }
}

const CHOICE_LETTERS = 'abcdefghijklmnopqrstuvwxyz'

export async function runQuiz(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  let positionals: string[]
  try {
    positionals = parseArgs({ args, allowPositionals: true, options: {} }).positionals
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }
  if (positionals.length > 1) {
    io.err('Usage: corvus quiz <quiz>')
    return 2
  }
  const notebookId = notebook()
  if (!notebookId) return 1

  const quizId = positionals[0]
  if (quizId === undefined) {
    listQuizzes(db, notebookId, io)
    return 0
  }
  const quiz = getArtifact(db, quizId)
  if (quiz?.kind !== 'quiz' || quiz.notebookId !== notebookId) {
    io.err(`No quiz ${quizId} in this notebook. Quizzes:`)
    listQuizzes(db, notebookId, io)
    return 1
  }
  const questions = quiz.payload.questions
  if (questions.length === 0) {
    io.out('This quiz has no questions.')
    return 0
  }

  const answers: (number | null)[] = []
  const lines = openLines(io)
  try {
    io.out(`${quiz.title}: ${questions.length} questions. ? if you don't know; q stops.`)
    for (const [i, question] of questions.entries()) {
      io.out('')
      io.out(`${i + 1}/${questions.length}  ${question.prompt}`)
      question.choices.forEach((choice, c) => {
        io.out(`  ${CHOICE_LETTERS[c]}) ${choice}`)
      })
      const answer = await readChoice(lines, io, question.choices.length)
      if (answer === undefined) break
      answers.push(answer)
      const right = `${CHOICE_LETTERS[question.answer]}) ${question.choices[question.answer]}`
      if (answer === question.answer) io.out('Right.')
      else
        io.out(answer === null ? `The answer is ${right}.` : `Not quite: the answer is ${right}.`)
      if (question.explanation.trim() !== '') io.out(question.explanation)
    }
  } finally {
    lines.close()
  }

  io.out('')
  if (answers.length < questions.length) {
    io.out(`Stopped after ${answers.length} of ${questions.length}. Nothing was saved.`)
    return 0
  }
  const attempt = addAttempt(db, quiz.id, answers)
  const correct = Math.round(attempt.score * questions.length)
  io.out(`Score: ${correct}/${questions.length} (${Math.round(attempt.score * 100)}%).`)
  return 0
}

/** The picked choice, null for "don't know", or undefined to stop. */
async function readChoice(
  lines: LineReader,
  io: CliIo,
  count: number,
): Promise<number | null | undefined> {
  const letters = CHOICE_LETTERS.slice(0, count)
  while (true) {
    const line = await lines.next()
    if (isStop(line)) return undefined
    const typed = line?.trim().toLowerCase() ?? ''
    if (typed === '?') return null
    const index = typed.length === 1 ? letters.indexOf(typed) : -1
    if (index >= 0) return index
    io.out(`Type a letter from a to ${letters.at(-1)}, ? if you don't know, or q to stop.`)
  }
}
