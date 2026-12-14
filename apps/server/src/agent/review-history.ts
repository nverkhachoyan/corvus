import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactDto, AttemptDto, FlashcardScheduleDto } from '@corvus/shared/artifacts'
import {
  type CardReview,
  getDeckReviewLog,
  getDeckSchedules,
  getNotebookDeckDueSummaries,
} from '../artifacts/fsrs.ts'
import { getArtifact, listArtifacts } from '../artifacts/store.ts'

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
  lastAt: string
  latestDetail: string | null
  dueNow: boolean | null
}

export type ReviewHistory = {
  quizzes: number
  quizAttempts: number
  decks: number
  cards: number
  dueCards: number
  reviewed: boolean
  items: ReviewItem[]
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

function quizItems(artifact: ArtifactDto & { kind: 'quiz' }): ReviewItem[] {
  const attempts = currentAttempts(artifact)
  return artifact.payload.questions.map((question, index) => {
    const outcomes: Outcome[] = []
    for (const attempt of attempts) {
      if (index >= attempt.answers.length) continue
      outcomes.push({ at: attempt.createdAt, ok: attempt.answers[index] === question.answer })
    }
    const last = latest(outcomes)
    let latestDetail: string | null = null
    if (last && !last.ok) {
      const lastAttempt = attempts.find((a) => a.createdAt === last.at)
      const picked = lastAttempt?.answers[index] ?? null
      const pickedText = picked === null ? undefined : question.choices[picked]
      const correct = snippet(question.choices[question.answer] ?? '', 80)
      latestDetail =
        pickedText === undefined
          ? `said they didn't know; answer "${correct}"`
          : `picked "${snippet(pickedText, 80)}"; answer "${correct}"`
    }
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
    decks: 0,
    cards: 0,
    dueCards: 0,
    reviewed: false,
    items: [],
  }
  for (const summary of summaries) {
    const artifact = getArtifact(db, summary.id)
    if (!artifact) continue
    if (artifact.kind === 'quiz') {
      out.quizzes += 1
      out.quizAttempts += currentAttempts(artifact).length
      out.items.push(...quizItems(artifact))
    } else {
      out.decks += 1
      out.cards += artifact.payload.cards.length
      out.dueCards += due.get(artifact.id)?.dueCount ?? 0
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
  out.items = out.items.filter((i) => i.misses > 0).sort(compareItems)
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
  if (item.kind === 'quiz') return `missed in ${item.misses} of ${counted(item.tries, 'attempt')}`
  const lapses =
    item.lapses > 0 ? `, forgotten ${counted(item.lapses, 'time')} in spaced review` : ''
  return `missed ${counted(item.misses, 'time')} over ${counted(item.tries, 'review')}${lapses}`
}

function itemLines(item: ReviewItem): string[] {
  const label = item.kind === 'quiz' ? `Q${item.index + 1}` : `card ${item.index + 1}`
  const noun = item.kind === 'quiz' ? 'Quiz' : 'Deck'
  const when = item.lastAt ? `; last tried ${item.lastAt.slice(0, 10)}` : ''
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

export function reviewHistoryText(history: ReviewHistory, limit: number): string {
  if (history.quizzes + history.decks === 0) {
    return 'No quizzes or flashcard decks here yet.'
  }
  const lines = [`Review history: ${totalsLine(history)}.`]
  if (!history.reviewed) {
    lines.push('Nothing has been answered or reviewed yet.')
    return lines.join('\n')
  }
  if (history.items.length === 0) {
    lines.push('No missed items: everything answered so far was right.')
    return lines.join('\n')
  }
  const shown = history.items.slice(0, limit)
  const stillMissing = shown.filter((i) => i.latestMissed)
  const recovered = shown.filter((i) => !i.latestMissed)
  const total = history.items.length
  lines.push(
    `${counted(total, 'item')} missed at least once${total > shown.length ? `, ${shown.length} shown` : ''}, shakiest first.`,
  )
  if (stillMissing.length > 0) {
    lines.push('', 'Missed on the latest try:')
    for (const item of stillMissing) lines.push(...itemLines(item))
  }
  if (recovered.length > 0) {
    lines.push('', 'Missed before, right on the latest try:')
    for (const item of recovered) lines.push(...itemLines(item))
  }
  lines.push(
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
  if (!history.reviewed) lines.push('Nothing answered or reviewed yet.')
  else if (history.items.length === 0) lines.push('Nothing missed so far.')
  else {
    lines.push(
      `${counted(missing, 'item')} missed on the latest try, ${history.items.length} missed at least once; list_review_history shows them.`,
    )
  }
  return lines.join('\n')
}
