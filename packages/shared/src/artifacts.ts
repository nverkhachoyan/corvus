export type ArtifactKind = 'quiz' | 'flashcards'

export type ArtifactScope = {
  refs?: string[]
  changesSince?: string
  query?: string
}

export type QuizQuestion = {
  prompt: string
  choices: string[]
  /** 0-based index into `choices`. */
  answer: number
  explanation: string
  citations: string[]
  studyLogIds?: string[]
}

export type Flashcard = {
  front: string
  back: string
  citations: string[]
  studyLogIds?: string[]
}

export type QuizPayload = { questions: QuizQuestion[] }
export type FlashcardsPayload = { cards: Flashcard[] }

export type ProvenanceDto = {
  sourceId: string
  path: string
  version: string
  currentVersion?: string | null
  stale?: boolean
  missing?: boolean
}

export const QUIZ_CONFIDENCE = ['sure', 'unsure', 'guess'] as const
export type QuizConfidence = (typeof QUIZ_CONFIDENCE)[number]

export type AttemptDto = {
  id: number
  /** Choice index for quizzes, or 1 (known) / 0 (again) for flashcards; null when skipped. */
  answers: (number | null)[]
  /** How sure the learner said they were of each quiz answer; absent when they didn't rate any. */
  confidence?: (QuizConfidence | null)[]
  /** What the learner wrote before seeing each question's choices; absent when they wrote nothing. */
  typed?: (string | null)[]
  score: number
  createdAt: string
  revision?: number
}

export type ArtifactSummaryDto = {
  id: string
  kind: ArtifactKind
  title: string
  scope: ArtifactScope
  itemCount: number
  model: string
  notebookId: string
  threadId: string | null
  createdAt: string
  updatedAt?: string | null
  revision?: number
  files: number
  staleFiles?: number
  attemptCount: number
  lastScore: number | null
  dueCount?: number
  nextDueAt?: string | null
}

export type ArtifactContent =
  | { kind: 'quiz'; payload: QuizPayload }
  | { kind: 'flashcards'; payload: FlashcardsPayload }

export type ArtifactDto = Omit<ArtifactSummaryDto, 'kind'> &
  ArtifactContent & {
    provenance: ProvenanceDto[]
    attempts: AttemptDto[]
  }

export type SubmitAttemptRequest = {
  answers: (number | null)[]
  confidence?: (QuizConfidence | null)[]
  typed?: (string | null)[]
}

/** Longest written answer an attempt keeps, in characters. */
export const MAX_TYPED_ANSWER = 2000

export const FSRS_RATINGS = ['again', 'hard', 'good', 'easy'] as const
export type FsrsRating = (typeof FSRS_RATINGS)[number]

export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning'

/** A flashcard that cites a passage of a book, placed under the paragraph it cites. */
export type PassageCardDto = {
  file: string
  block: string
  deckId: string
  deckTitle: string
  cardIndex: number
  front: string
  back: string
  state: FsrsCardState
  /** Null for a card never studied. */
  dueAt: string | null
  isDue: boolean
  lapses: number
}

export type SectionCards = { cards: number; due: number }

/** Cards per book file, each counted once in a file even when it cites several of its paragraphs. */
export function cardsPerFile(cards: readonly PassageCardDto[]): Map<string, SectionCards> {
  const seen = new Set<string>()
  const out = new Map<string, SectionCards>()
  for (const card of cards) {
    const key = `${card.file}\n${card.deckId}\n${card.cardIndex}`
    if (seen.has(key)) continue
    seen.add(key)
    const counts = out.get(card.file) ?? { cards: 0, due: 0 }
    counts.cards += 1
    if (card.isDue) counts.due += 1
    out.set(card.file, counts)
  }
  return out
}

export type FlashcardScheduleDto = {
  artifactId: string
  cardIndex: number
  state: FsrsCardState
  dueAt: string
  stability: number
  difficulty: number
  scheduledDays: number
  learningSteps: number
  reps: number
  lapses: number
  lastReviewAt: string | null
  isDue: boolean
}

type FlashcardRatingPreviewDto = {
  dueAt: string
  intervalMs: number
}

export type FlashcardRatingPreviewsDto = Record<FsrsRating, FlashcardRatingPreviewDto>

export type DueFlashcardDto = {
  artifactId: string
  deckTitle: string
  cardIndex: number
  card: Flashcard
  schedule: FlashcardScheduleDto
  previews: FlashcardRatingPreviewsDto
}

export type DueQueueDto = {
  dueCount: number
  newCount: number
  learningCount: number
  reviewCount: number
  totalCards: number
  nextDueAt: string | null
  items: DueFlashcardDto[]
}

export type ReviewFlashcardRequest = { rating: FsrsRating }

export type UndoFlashcardReviewResponse = {
  schedule: FlashcardScheduleDto
  previews: FlashcardRatingPreviewsDto
}

export type ReviewFlashcardResponse = UndoFlashcardReviewResponse & { reviewId: string }

export type DeckProgressDto = {
  stages: { new: number; learning: number; young: number; mature: number }
  /** Spaced-review ratings in the last `days` days of cards that were already in review. */
  retention: { days: number; reviews: number; remembered: number }
  /** Due times of studied cards due within `days` days, overdue included, soonest first. */
  upcoming: { days: number; dueAt: string[] }
}

/** The deck a quiz's missed questions go to, and which questions of its current revision are in it. */
export type MissedCardsDto = {
  deck: { id: string; title: string; cardCount: number } | null
  questions: number[]
}

export type AddMissedCardsRequest = { questions: number[] }

export type AddMissedCardsResponse = MissedCardsDto & { added: number }
