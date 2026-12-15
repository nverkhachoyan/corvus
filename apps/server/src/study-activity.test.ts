import type { DatabaseSync } from 'node:sqlite'
import { ACTIVITY_DAYS } from '@corvus/shared/study-activity'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveArtifact } from './artifacts/store.ts'
import { openMemoryDb } from './store/db.ts'
import { studyActivity, studyDay, studyRhythmDigest } from './study-activity.ts'

const LA = 'America/Los_Angeles'
// Monday 2026-12-14, 10 AM in Los Angeles.
const NOW = new Date('2026-12-14T18:00:00.000Z')

let db: DatabaseSync
let seq = 0

function artifact(kind: 'quiz' | 'flashcards', notebookId = 'default'): string {
  const common = {
    title: kind,
    scope: { query: 'test' },
    model: 'test-model',
    notebookId,
    threadId: null,
    provenance: [],
  }
  const citations = ['src:f.md#L1-2']
  if (kind === 'flashcards') {
    return saveArtifact(db, {
      ...common,
      kind,
      payload: { cards: [1, 2, 3].map((n) => ({ front: `F${n}`, back: 'B', citations })) },
    })
  }
  return saveArtifact(db, {
    ...common,
    kind,
    payload: {
      questions: [1, 2, 3, 4].map((n) => ({
        prompt: `Q${n}`,
        choices: ['a', 'b'],
        answer: 0,
        explanation: 'x',
        citations,
      })),
    },
  })
}

function rate(deck: string, at: string, rating = 'good', priorState: number | null = 2): void {
  seq += 1
  db.prepare(
    `INSERT INTO flashcard_reviews (id, artifact_id, card_index, rating, reviewed_at, prior_json)
     VALUES (?, ?, 0, ?, ?, ?)`,
  ).run(
    `r${seq}`,
    deck,
    rating,
    at,
    priorState === null ? null : JSON.stringify({ state: priorState }),
  )
}

function attempt(id: string, answers: (number | null)[], score: number, at: string): void {
  db.prepare(
    'INSERT INTO attempts (artifact_id, answers_json, score, created_at) VALUES (?, ?, ?, ?)',
  ).run(id, JSON.stringify(answers), score, at)
}

function book(id: string, notebookId = 'default'): void {
  db.prepare('INSERT INTO sources (id, kind, root_path, notebook_id) VALUES (?, ?, ?, ?)').run(
    id,
    'book',
    `/books/${id}`,
    notebookId,
  )
}

function recall(bookId: string, at: string, notebookId = 'default'): void {
  seq += 1
  db.prepare(
    `INSERT INTO section_recalls (id, notebook_id, book_id, chapter, file, outcome, recalled_at)
     VALUES (?, ?, ?, 'ch1', 'ch1/a.md', 'solid', ?)`,
  ).run(`c${seq}`, notebookId, bookId, at)
}

function open(bookId: string, file: string, at: string, notebookId = 'default'): void {
  db.prepare(
    'INSERT INTO section_opens (book_id, file, notebook_id, opened_at) VALUES (?, ?, ?, ?)',
  ).run(bookId, file, notebookId, at)
}

const day = (date: string) => {
  const found = studyActivity(db, 'default', NOW, LA).days.find((d) => d.date === date)
  if (!found) throw new Error(`no ${date}`)
  return found
}

beforeEach(() => {
  db = openMemoryDb()
})

describe('studyActivity', () => {
  it('lists every day of the window on the learner clock, oldest first', () => {
    const activity = studyActivity(db, 'default', NOW, LA)
    expect(activity.days).toHaveLength(ACTIVITY_DAYS)
    expect(activity.days.at(-1)?.date).toBe('2026-12-14')
    expect(activity.days[0]?.date).toBe('2026-09-22')
    expect(activity).toMatchObject({ streak: 0, lastStudied: null })
    expect(activity.summary).toEqual({
      days: 0,
      reviews: 0,
      remembered: 0,
      quizQuestions: 0,
      quizRight: 0,
    })
  })

  it('counts a late-evening review on the learner day, not the UTC one', () => {
    const deck = artifact('flashcards')
    // 11 PM Sunday Dec 13 in Los Angeles is Monday 07:00 UTC.
    rate(deck, '2026-12-14T07:00:00.000Z')
    expect(day('2026-12-13').cards).toBe(1)
    expect(day('2026-12-14').cards).toBe(0)
    const tokyo = studyActivity(db, 'default', NOW, 'Asia/Tokyo').days
    expect(tokyo.find((d) => d.date === '2026-12-14')?.cards).toBe(1)
  })

  it('counts cards, deck passes, quizzes, recalls and first reads, for this notebook only', () => {
    db.prepare(
      "INSERT INTO notebooks (id, name, created_at) VALUES ('other', 'Other', 'now')",
    ).run()
    const deck = artifact('flashcards')
    const quiz = artifact('quiz')
    const elsewhere = artifact('flashcards', 'other')
    book('bk')
    book('bk2', 'other')
    rate(deck, '2026-12-12T20:00:00.000Z')
    rate(deck, '2026-12-12T21:00:00.000Z', 'again')
    rate(elsewhere, '2026-12-12T21:00:00.000Z')
    attempt(deck, [1, 0, null], 1 / 3, '2026-12-12T22:00:00.000Z')
    attempt(quiz, [0, 1, 0, 0], 0.75, '2026-12-12T22:30:00.000Z')
    recall('bk', '2026-12-12T23:00:00.000Z')
    recall('bk2', '2026-12-12T23:00:00.000Z', 'other')
    open('bk', 'ch1/a.md', '2026-12-12T19:00:00.000Z')
    open('bk', 'ch1/b.md', '2026-12-12T19:30:00.000Z')
    open('bk2', 'ch1/a.md', '2026-12-12T19:30:00.000Z', 'other')
    expect(day('2026-12-12')).toEqual({
      date: '2026-12-12',
      cards: 4,
      quizzes: 1,
      recalls: 1,
      sections: 2,
    })
    const { summary } = studyActivity(db, 'default', NOW, LA)
    expect(summary).toEqual({ days: 1, reviews: 2, remembered: 1, quizQuestions: 4, quizRight: 3 })
  })

  it('leaves out ratings older than the window and new cards from retention', () => {
    const deck = artifact('flashcards')
    rate(deck, '2026-09-01T20:00:00.000Z')
    rate(deck, '2026-12-13T20:00:00.000Z', 'again', 0)
    rate(deck, '2026-12-01T20:00:00.000Z', 'again')
    const activity = studyActivity(db, 'default', NOW, LA)
    expect(activity.days.reduce((n, d) => n + d.cards, 0)).toBe(2)
    expect(activity.summary).toMatchObject({ days: 1, reviews: 0, remembered: 0 })
    expect(activity.lastStudied).toBe('2026-12-13')
  })

  it('keeps a streak alive while today is still empty and ends it at a gap', () => {
    const deck = artifact('flashcards')
    for (const date of ['2026-12-09', '2026-12-11', '2026-12-12', '2026-12-13']) {
      rate(deck, `${date}T20:00:00.000Z`)
    }
    expect(studyActivity(db, 'default', NOW, LA).streak).toBe(3)
    rate(deck, '2026-12-14T17:00:00.000Z')
    expect(studyActivity(db, 'default', NOW, LA).streak).toBe(4)
  })

  it('has no streak once yesterday was missed', () => {
    const deck = artifact('flashcards')
    rate(deck, '2026-12-12T20:00:00.000Z')
    expect(studyActivity(db, 'default', NOW, LA)).toMatchObject({
      streak: 0,
      lastStudied: '2026-12-12',
    })
  })
})

describe('studyRhythmDigest', () => {
  it('is left out when nothing was studied in the window', () => {
    expect(studyRhythmDigest(db, 'default', NOW, LA)).toBeNull()
  })

  it('sums up the last seven days', () => {
    const deck = artifact('flashcards')
    const quiz = artifact('quiz')
    book('bk')
    rate(deck, '2026-12-12T20:00:00.000Z')
    rate(deck, '2026-12-13T20:00:00.000Z', 'again')
    attempt(quiz, [0, 1, 0, 0], 0.75, '2026-12-13T21:00:00.000Z')
    recall('bk', '2026-12-13T22:00:00.000Z')
    open('bk', 'ch1/a.md', '2026-12-13T19:00:00.000Z')
    expect(studyRhythmDigest(db, 'default', NOW, LA)).toBe(
      [
        '## Study rhythm',
        'Studied on 2 of the last 7 days, a 2-day streak (nothing yet today).',
        'Last 7 days: 2 cards rated (50% of 2 reviews of learned cards remembered); 1 quiz (3 of 4 questions right); 1 recall check; 1 section read for the first time.',
      ].join('\n'),
    )
  })

  it('says when the learner last studied after a quiet week', () => {
    const deck = artifact('flashcards')
    rate(deck, '2026-11-30T20:00:00.000Z')
    expect(studyRhythmDigest(db, 'default', NOW, LA)).toBe(
      '## Study rhythm\nNothing studied in the last 7 days; last studied on 2026-11-30.',
    )
  })
})

describe('studyDay', () => {
  it("lists one learner day's decks, quiz scores, recalls and first reads, and nothing from either side", async () => {
    const deck = artifact('flashcards')
    const quiz = artifact('quiz')
    db.prepare(
      "INSERT INTO notebooks (id, name, created_at) VALUES ('other', 'Other', 'now')",
    ).run()
    const otherNotebook = artifact('flashcards', 'other')
    book('bk')
    // 2026-12-13 in Los Angeles runs from 08:00Z on the 13th to 08:00Z on the 14th.
    rate(deck, '2026-12-13T07:59:00.000Z')
    rate(deck, '2026-12-13T09:00:00.000Z')
    rate(deck, '2026-12-14T07:00:00.000Z', 'again')
    attempt(deck, [1, null, 0], 0, '2026-12-13T10:00:00.000Z')
    attempt(quiz, [0, 0, 1, 1], 0.5, '2026-12-13T11:00:00.000Z')
    attempt(quiz, [0, 0, 0, 0], 1, '2026-12-13T12:00:00.000Z')
    attempt(quiz, [0, 0, 0, 0], 1, '2026-12-14T08:00:00.000Z')
    rate(otherNotebook, '2026-12-13T09:00:00.000Z')
    recall('bk', '2026-12-13T20:00:00.000Z')
    open('bk', 'ch1/a.md', '2026-12-13T19:00:00.000Z')
    open('bk', 'ch1/b.md', '2026-12-14T09:00:00.000Z')

    const detail = await studyDay(db, 'default', '2026-12-13', LA)
    expect(detail.date).toBe('2026-12-13')
    expect(detail.decks).toEqual([{ id: deck, title: 'flashcards', cards: 4 }])
    expect(detail.quizzes).toEqual([
      {
        id: quiz,
        title: 'quiz',
        scores: [
          { right: 2, questions: 4 },
          { right: 4, questions: 4 },
        ],
      },
    ])
    const unread = {
      bookId: 'bk',
      bookTitle: 'bk',
      chapter: null,
      file: 'ch1/a.md',
      sectionTitle: null,
    }
    expect(detail.recalls).toEqual([{ ...unread, outcome: 'solid' }])
    expect(detail.sections).toEqual([unread])

    const cardsThatDay = day('2026-12-13').cards
    expect(detail.decks.reduce((sum, d) => sum + d.cards, 0)).toBe(cardsThatDay)
  })

  it('is empty on a day with nothing studied', async () => {
    expect(await studyDay(db, 'default', '2026-12-01', LA)).toEqual({
      date: '2026-12-01',
      decks: [],
      quizzes: [],
      recalls: [],
      sections: [],
    })
  })
})
