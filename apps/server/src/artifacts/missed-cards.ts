import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactDto, Flashcard, MissedCardsDto, QuizQuestion } from '@corvus/shared/artifacts'
import { normalizeFront } from './fsrs.ts'
import { nextProvenance } from './rework.ts'
import { MAX_CARDS } from './schemas.ts'
import { getArtifact, saveArtifact, updateArtifact } from './store.ts'

const MAX_TITLE = 120

type Quiz = ArtifactDto & { kind: 'quiz' }
type Deck = ArtifactDto & { kind: 'flashcards' }

// A question that points at its options ("Which of the following…", "…is NOT…") can't be
// answered without them, so they go on the card's front.
const POINTS_AT_CHOICES = /\b(?:the following|of these|listed)\b|\*\*not\*\*/i
const NEGATED = /\b(?:NOT|EXCEPT)\b/

function needsChoices(prompt: string): boolean {
  return POINTS_AT_CHOICES.test(prompt) || NEGATED.test(prompt)
}

export function missedQuestionCard(question: QuizQuestion): Flashcard {
  const answer = question.choices[question.answer] ?? ''
  const front = needsChoices(question.prompt)
    ? `${question.prompt}\n\n${question.choices.map((c) => `- ${c}`).join('\n')}`
    : question.prompt
  return {
    front,
    back: `**${answer}**\n\n${question.explanation}`,
    citations: question.citations,
    ...(question.studyLogIds ? { studyLogIds: question.studyLogIds } : {}),
  }
}

export function missedDeckTitle(quizTitle: string): string {
  const title = `Missed: ${quizTitle}`
  return title.length <= MAX_TITLE ? title : `${title.slice(0, MAX_TITLE - 1)}…`
}

function linkedDeck(db: DatabaseSync, quizId: string): Deck | null {
  const row = db
    .prepare('SELECT deck_id FROM quiz_missed_cards WHERE quiz_id = ? ORDER BY created_at LIMIT 1')
    .get(quizId)
  if (!row) return null
  const deck = getArtifact(db, String(row.deck_id))
  return deck?.kind === 'flashcards' ? deck : null
}

function addedQuestions(db: DatabaseSync, quiz: Quiz): number[] {
  return db
    .prepare(
      `SELECT question_index FROM quiz_missed_cards
       WHERE quiz_id = ? AND quiz_revision = ? ORDER BY question_index`,
    )
    .all(quiz.id, quiz.revision ?? 1)
    .map((row) => Number(row.question_index))
}

function toDto(deck: Deck | null, questions: number[]): MissedCardsDto {
  return {
    deck: deck ? { id: deck.id, title: deck.title, cardCount: deck.payload.cards.length } : null,
    questions,
  }
}

export function getMissedCards(db: DatabaseSync, quiz: Quiz): MissedCardsDto {
  const deck = linkedDeck(db, quiz.id)
  return toDto(deck, deck ? addedQuestions(db, quiz) : [])
}

export type AddMissedCardsResult =
  | { ok: true; added: number; missed: MissedCardsDto }
  | { ok: false; status: 400 | 404 | 409; error: string }

export function addMissedCards(
  db: DatabaseSync,
  quizId: string,
  questionIndexes: readonly number[],
  now: Date = new Date(),
): AddMissedCardsResult {
  const quiz = getArtifact(db, quizId)
  if (!quiz) return { ok: false, status: 404, error: `Artifact not found: ${quizId}` }
  if (quiz.kind !== 'quiz') {
    return { ok: false, status: 400, error: `${quiz.title} is a flashcard deck, not a quiz` }
  }
  const questions = quiz.payload.questions
  const bad = questionIndexes.find((i) => i < 0 || i >= questions.length)
  if (bad !== undefined) {
    return {
      ok: false,
      status: 400,
      error: `The quiz has questions 1 to ${questions.length}, not ${bad + 1}`,
    }
  }

  const deck = linkedDeck(db, quiz.id)
  const done = new Set(deck ? addedQuestions(db, quiz) : [])
  const existingFronts = new Set((deck?.payload.cards ?? []).map((c) => normalizeFront(c.front)))
  const fresh: { index: number; card: Flashcard }[] = []
  const linkOnly: number[] = []
  for (const index of [...new Set(questionIndexes)].sort((a, b) => a - b)) {
    if (done.has(index)) continue
    const question = questions[index]
    if (!question) continue
    const card = missedQuestionCard(question)
    const front = normalizeFront(card.front)
    if (existingFronts.has(front)) {
      linkOnly.push(index)
      continue
    }
    existingFronts.add(front)
    fresh.push({ index, card })
  }

  const cards = [...(deck?.payload.cards ?? []), ...fresh.map((f) => f.card)]
  if (cards.length > MAX_CARDS) {
    return {
      ok: false,
      status: 409,
      error: `${deck?.title ?? missedDeckTitle(quiz.title)} would have ${cards.length} cards; a deck holds at most ${MAX_CARDS}`,
    }
  }
  if (fresh.length === 0 && linkOnly.length === 0) {
    return { ok: true, added: 0, missed: getMissedCards(db, quiz) }
  }

  let deckId = deck?.id
  if (fresh.length > 0) {
    const provenance = nextProvenance(deck?.provenance ?? [], quiz.provenance, cards)
    if (deck) {
      updateArtifact(db, deck.id, {
        kind: 'flashcards',
        payload: { cards },
        title: deck.title,
        scope: deck.scope,
        model: deck.model,
        threadId: deck.threadId,
        provenance,
      })
    } else {
      deckId = saveArtifact(db, {
        kind: 'flashcards',
        payload: { cards },
        title: missedDeckTitle(quiz.title),
        scope: quiz.scope,
        model: quiz.model,
        notebookId: quiz.notebookId,
        threadId: quiz.threadId,
        provenance,
      })
    }
  }
  if (deckId === undefined) return { ok: true, added: 0, missed: getMissedCards(db, quiz) }

  const link = db.prepare(
    `INSERT OR IGNORE INTO quiz_missed_cards
       (quiz_id, quiz_revision, question_index, deck_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
  for (const index of [...fresh.map((f) => f.index), ...linkOnly]) {
    link.run(quiz.id, quiz.revision ?? 1, index, deckId, now.toISOString())
  }
  return { ok: true, added: fresh.length, missed: getMissedCards(db, quiz) }
}
