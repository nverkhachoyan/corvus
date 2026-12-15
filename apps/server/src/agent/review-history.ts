import type { DatabaseSync } from 'node:sqlite'
import type {
  ArtifactDto,
  AttemptDto,
  DeckProgressDto,
  FlashcardScheduleDto,
  QuizConfidence,
} from '@corvus/shared/artifacts'
import { getDeckProgress, RETENTION_WINDOW_DAYS, studiedCards } from '../artifacts/deck-stats.ts'
import {
  type CardReview,
  getDeckReviewLog,
  getDeckSchedules,
  getNotebookDeckDueSummaries,
} from '../artifacts/fsrs.ts'
import { getArtifact, listArtifacts } from '../artifacts/store.ts'
import { dateIn, type LearnerZone } from '../learner-time.ts'
import { CONFIDENCE_LABEL } from './review.ts'

const SNIPPET = 120

type Outcome = { at: string; ok: boolean }

type ReviewItem = {
  artifactId: string
  title: string
  kind: 'quiz' | 'flashcards'
  index: number
  prompt: string
  citations: string[]
  studyLogIds: string[]
  tries: number
  misses: number
  lapses: number
  latestMissed: boolean
  /** Right on the latest try, but the learner marked it as a guess. */
  latestGuessed: boolean
  lastAt: string
  latestDetail: string | null
  dueNow: boolean | null
}

type Calibration = Record<QuizConfidence, { rated: number; right: number }>

export type ReviewHistory = {
  quizzes: number
  quizAttempts: number
  /** Quiz answers by the confidence the learner gave them, on attempts where they rated any. */
  calibration: Calibration
  decks: number
  cards: number
  dueCards: number
  reviewed: boolean
  items: ReviewItem[]
  deckProgress: { artifactId: string; title: string; progress: DeckProgressDto }[]
}

function snippet(text: string, max = SNIPPET): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

// Attempts saved against an earlier revision index a different list of items, so they are skipped.
function currentAttempts(artifact: ArtifactDto): AttemptDto[] {
  const revision = artifact.revision ?? 1
  return artifact.attempts.filter((a) => (a.revision ?? 1) === revision)
}

function latest(outcomes: readonly Outcome[]): Outcome | undefined {
  return outcomes.reduce<Outcome | undefined>(
    (best, o) => (best === undefined || o.at > best.at ? o : best),
    undefined,
  )
}

function emptyCalibration(): Calibration {
  return {
    sure: { rated: 0, right: 0 },
    unsure: { rated: 0, right: 0 },
    guess: { rated: 0, right: 0 },
  }
}

function addCalibration(into: Calibration, artifact: ArtifactDto & { kind: 'quiz' }): void {
  for (const attempt of currentAttempts(artifact)) {
    attempt.confidence?.forEach((confidence, index) => {
      if (confidence === null) return
      const question = artifact.payload.questions[index]
      into[confidence].rated += 1
      if (question && attempt.answers[index] === question.answer) into[confidence].right += 1
    })
  }
}

function confidenceTag(confidence: QuizConfidence | null, right: boolean): string {
  if (confidence === null) return ''
  if (!right && confidence === 'sure') return '; marked sure (a confident miss)'
  return `; marked ${CONFIDENCE_LABEL[confidence]}`
}

function quizItems(artifact: ArtifactDto & { kind: 'quiz' }): ReviewItem[] {
  const attempts = currentAttempts(artifact)
  return artifact.payload.questions.map((question, index) => {
    const outcomes: Outcome[] = []
    for (const attempt of attempts) {
      if (index >= attempt.answers.length) continue
      outcomes.push({ at: attempt.createdAt, ok: attempt.answers[index] === question.answer })
    }
    const last = latest(outcomes)
    const lastAttempt = last ? attempts.find((a) => a.createdAt === last.at) : undefined
    const confidence = lastAttempt?.confidence?.[index] ?? null
    const typed = lastAttempt?.typed?.[index] ?? null
    const wrote = typed === null ? '' : `wrote "${snippet(typed, 160)}" before the choices; `
    const correct = snippet(question.choices[question.answer] ?? '', 80)
    let latestDetail: string | null = null
    if (last && !last.ok) {
      const picked = lastAttempt?.answers[index] ?? null
      const pickedText = picked === null ? undefined : question.choices[picked]
      latestDetail =
        pickedText === undefined
          ? `${wrote}said they didn't know; answer "${correct}"`
          : `${wrote}picked "${snippet(pickedText, 80)}"${confidenceTag(confidence, false)}; answer "${correct}"`
    }
    const latestGuessed = last?.ok === true && confidence === 'guess'
    if (latestGuessed) latestDetail = `${wrote}right, but marked as a guess; answer "${correct}"`
    return {
      artifactId: artifact.id,
      title: artifact.title,
      kind: 'quiz',
      index,
      prompt: question.prompt,
      citations: question.citations,
      studyLogIds: question.studyLogIds ?? [],
      tries: outcomes.length,
      misses: outcomes.filter((o) => !o.ok).length,
      lapses: 0,
      latestMissed: last ? !last.ok : false,
      latestGuessed,
      lastAt: last?.at ?? '',
      latestDetail,
      dueNow: null,
    }
  })
}

function deckItems(
  artifact: ArtifactDto & { kind: 'flashcards' },
  schedules: ReadonlyMap<number, FlashcardScheduleDto>,
  reviewLog: ReadonlyMap<number, readonly CardReview[]>,
): ReviewItem[] {
  const attempts = currentAttempts(artifact)
  return artifact.payload.cards.map((card, index) => {
    const passes: Outcome[] = []
    for (const attempt of attempts) {
      const rating = attempt.answers[index]
      if (rating === 0 || rating === 1) passes.push({ at: attempt.createdAt, ok: rating === 1 })
    }
    const schedule = schedules.get(index)
    const reviewed = schedule && schedule.reps > 0 ? schedule : undefined
    const logged = reviewLog.get(index) ?? []
    const outcomes = [...passes]
    let forgotten = reviewed?.lapses ?? 0
    if (logged.length > 0) {
      for (const r of logged) outcomes.push({ at: r.reviewedAt, ok: r.rating !== 'again' })
      forgotten = Math.max(forgotten, logged.filter((r) => r.rating === 'again').length)
    } else if (reviewed?.lastReviewAt && reviewed.state !== 'learning') {
      // Ratings from before the review log existed: relearning means the last one was Again.
      outcomes.push({ at: reviewed.lastReviewAt, ok: reviewed.state === 'review' })
    }
    const lapses = reviewed?.lapses ?? 0
    const last = latest(outcomes)
    const lastRating = logged.at(-1)
    return {
      artifactId: artifact.id,
      title: artifact.title,
      kind: 'flashcards',
      index,
      prompt: card.front,
      citations: card.citations,
      studyLogIds: card.studyLogIds ?? [],
      tries: passes.length + Math.max(reviewed?.reps ?? 0, logged.length),
      misses: passes.filter((o) => !o.ok).length + forgotten,
      lapses,
      latestMissed: last ? !last.ok : false,
      latestGuessed: false,
      lastAt: last?.at ?? reviewed?.lastReviewAt ?? '',
      latestDetail:
        lastRating && last?.at === lastRating.reviewedAt
          ? `rated "${lastRating.rating}" in spaced review`
          : null,
      dueNow: reviewed ? reviewed.isDue : null,
    }
  })
}

function compareItems(a: ReviewItem, b: ReviewItem): number {
  if (a.latestMissed !== b.latestMissed) return a.latestMissed ? -1 : 1
  if (a.latestGuessed !== b.latestGuessed) return a.latestGuessed ? -1 : 1
  if (a.misses !== b.misses) return b.misses - a.misses
  const rateA = a.misses / Math.max(1, a.tries)
  const rateB = b.misses / Math.max(1, b.tries)
  if (rateA !== rateB) return rateB - rateA
  return b.lastAt.localeCompare(a.lastAt)
}

export function reviewHistory(
  db: DatabaseSync,
  notebookId: string,
  options: { artifactId?: string; now?: Date } = {},
): ReviewHistory {
  const now = options.now ?? new Date()
  const summaries = listArtifacts(db, notebookId).filter(
    (a) => options.artifactId === undefined || a.id === options.artifactId,
  )
  const due = getNotebookDeckDueSummaries(db, notebookId, now)
  const out: ReviewHistory = {
    quizzes: 0,
    quizAttempts: 0,
    calibration: emptyCalibration(),
    decks: 0,
    cards: 0,
    dueCards: 0,
    reviewed: false,
    items: [],
    deckProgress: [],
  }
  for (const summary of summaries) {
    const artifact = getArtifact(db, summary.id)
    if (!artifact) continue
    if (artifact.kind === 'quiz') {
      out.quizzes += 1
      out.quizAttempts += currentAttempts(artifact).length
      addCalibration(out.calibration, artifact)
      out.items.push(...quizItems(artifact))
    } else {
      out.decks += 1
      out.cards += artifact.payload.cards.length
      out.dueCards += due.get(artifact.id)?.dueCount ?? 0
      out.deckProgress.push({
        artifactId: artifact.id,
        title: artifact.title,
        progress: getDeckProgress(db, artifact.id, artifact.payload.cards.length, now),
      })
      out.items.push(
        ...deckItems(
          artifact,
          getDeckSchedules(db, artifact.id, now),
          getDeckReviewLog(db, artifact.id),
        ),
      )
    }
  }
  out.reviewed = out.items.some((i) => i.tries > 0)
  out.items = out.items.filter((i) => i.misses > 0 || i.latestGuessed).sort(compareItems)
  return out
}

function counted(n: number, noun: string, plural = `${noun}s`): string {
  return `${n} ${n === 1 ? noun : plural}`
}

function totalsLine(h: ReviewHistory): string {
  const parts: string[] = []
  if (h.quizzes > 0) {
    parts.push(
      `${counted(h.quizzes, 'quiz', 'quizzes')} (${counted(h.quizAttempts, 'recorded attempt')})`,
    )
  }
  if (h.decks > 0) {
    parts.push(
      `${counted(h.decks, 'flashcard deck')} (${counted(h.cards, 'card')}, ${h.dueCards} in the due queue now)`,
    )
  }
  return parts.join(', ')
}

function triesNote(item: ReviewItem): string {
  if (item.kind === 'quiz') {
    return item.misses > 0
      ? `missed in ${item.misses} of ${counted(item.tries, 'attempt')}`
      : `never missed in ${counted(item.tries, 'attempt')}`
  }
  const lapses =
    item.lapses > 0 ? `, forgotten ${counted(item.lapses, 'time')} in spaced review` : ''
  return `missed ${counted(item.misses, 'time')} over ${counted(item.tries, 'review')}${lapses}`
}

function itemLines(item: ReviewItem, zone: LearnerZone): string[] {
  const label = item.kind === 'quiz' ? `Q${item.index + 1}` : `card ${item.index + 1}`
  const noun = item.kind === 'quiz' ? 'Quiz' : 'Deck'
  const when = item.lastAt ? `; last tried ${dateIn(new Date(item.lastAt), zone)}` : ''
  const due = item.dueNow === true ? '; due now' : ''
  const lines = [
    `- ${noun} "${item.title}" [${item.artifactId}] ${label}: "${snippet(item.prompt)}"`,
    `  ${triesNote(item)}${when}${due}`,
  ]
  if (item.latestDetail) lines.push(`  latest: ${item.latestDetail}`)
  if (item.citations.length > 0) lines.push(`  cites: ${item.citations.join(', ')}`)
  if (item.studyLogIds.length > 0) {
    lines.push(`  study log: ${item.studyLogIds.map((id) => `[${id}]`).join(' ')}`)
  }
  return lines
}

const LOW_RETENTION = 0.8
const MIN_RETENTION_REVIEWS = 10

function percent(part: number, whole: number): number {
  return Math.round((part / whole) * 100)
}

function retentionNote({ reviews, remembered, days }: DeckProgressDto['retention']): string {
  if (reviews === 0) return `no ratings of cards in review in the last ${days} days`
  const low =
    reviews >= MIN_RETENTION_REVIEWS && remembered / reviews < LOW_RETENTION
      ? ', below the 90% the schedule aims for'
      : ''
  return `remembered ${remembered} of ${counted(reviews, 'review')} (${percent(remembered, reviews)}%) in the last ${days} days${low}`
}

function deckProgressLines(history: ReviewHistory): string[] {
  const studied = history.deckProgress.filter((d) => studiedCards(d.progress) > 0)
  if (studied.length === 0) return []
  const lines = ['', 'Flashcard decks in spaced review:']
  for (const { artifactId, title, progress } of studied) {
    const { stages, upcoming } = progress
    lines.push(
      `- Deck "${title}" [${artifactId}]: ${stages.new} new, ${stages.learning} learning, ` +
        `${stages.young} young, ${stages.mature} mature (interval 21+ days); ` +
        `${retentionNote(progress.retention)}; ${upcoming.dueAt.length} due within ${upcoming.days} days`,
    )
  }
  return lines
}

function calibrationLine(calibration: Calibration): string | null {
  const parts = (['sure', 'unsure', 'guess'] as const).flatMap((level) => {
    const { rated, right } = calibration[level]
    return rated > 0 ? [`${CONFIDENCE_LABEL[level]} ${rated} (${right} right)`] : []
  })
  if (parts.length === 0) return null
  const sure = calibration.sure
  const confidentMisses = sure.rated - sure.right
  const misses =
    confidentMisses > 0 ? `; ${counted(confidentMisses, 'confident miss', 'confident misses')}` : ''
  return `Confidence the learner gave quiz answers: ${parts.join(', ')}${misses}.`
}

export function reviewHistoryText(
  history: ReviewHistory,
  limit: number,
  zone: LearnerZone,
): string {
  if (history.quizzes + history.decks === 0) {
    return 'No quizzes or flashcard decks here yet.'
  }
  const lines = [`Review history: ${totalsLine(history)}.`]
  if (!history.reviewed) {
    lines.push('Nothing has been answered or reviewed yet.')
    return lines.join('\n')
  }
  const calibration = calibrationLine(history.calibration)
  if (calibration) lines.push(calibration)
  if (history.items.length === 0) {
    lines.push('No missed items: everything answered so far was right.')
    return [...lines, ...deckProgressLines(history)].join('\n')
  }
  const shown = history.items.slice(0, limit)
  const stillMissing = shown.filter((i) => i.latestMissed)
  const guessed = shown.filter((i) => i.latestGuessed)
  const recovered = shown.filter((i) => !i.latestMissed && !i.latestGuessed)
  const total = history.items.length
  const everMissed = history.items.filter((i) => i.misses > 0).length
  const guessedTotal = history.items.filter((i) => i.latestGuessed && i.misses === 0).length
  const guessNote = guessedTotal > 0 ? ` and ${guessedTotal} only guessed right` : ''
  lines.push(
    `${counted(everMissed, 'item')} missed at least once${guessNote}${total > shown.length ? `, ${shown.length} shown` : ''}, shakiest first.`,
  )
  if (stillMissing.length > 0) {
    lines.push('', 'Missed on the latest try:')
    for (const item of stillMissing) lines.push(...itemLines(item, zone))
  }
  if (guessed.length > 0) {
    lines.push('', 'Right on the latest try, but marked as a guess (not known yet):')
    for (const item of guessed) lines.push(...itemLines(item, zone))
  }
  if (recovered.length > 0) {
    lines.push('', 'Missed before, right on the latest try:')
    for (const item of recovered) lines.push(...itemLines(item, zone))
  }
  lines.push(
    ...deckProgressLines(history),
    '',
    'Read the cited passages before explaining. A fresh quiz or deck on these should reword ' +
      'the idea, not repeat the item.',
  )
  return lines.join('\n')
}

export function reviewDigest(db: DatabaseSync, notebookId: string, now?: Date): string | null {
  const history = reviewHistory(db, notebookId, { now })
  if (history.quizzes + history.decks === 0) return null
  const lines = ['## Review', `${totalsLine(history)}.`]
  const missing = history.items.filter((i) => i.latestMissed).length
  const everMissed = history.items.filter((i) => i.misses > 0).length
  if (!history.reviewed) lines.push('Nothing answered or reviewed yet.')
  else if (everMissed === 0) lines.push('Nothing missed so far.')
  else {
    lines.push(
      `${counted(missing, 'item')} missed on the latest try, ${everMissed} missed at least once; list_review_history shows them.`,
    )
  }
  const calibration = calibrationLine(history.calibration)
  if (calibration) lines.push(calibration)
  let reviews = 0
  let remembered = 0
  for (const { progress } of history.deckProgress) {
    reviews += progress.retention.reviews
    remembered += progress.retention.remembered
  }
  if (reviews > 0) {
    lines.push(
      `Flashcards remembered in spaced review over the last ${RETENTION_WINDOW_DAYS} days: ${percent(remembered, reviews)}% of ${counted(reviews, 'review')}.`,
    )
  }
  return lines.join('\n')
}
