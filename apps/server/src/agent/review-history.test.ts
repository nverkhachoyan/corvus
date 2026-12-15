import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewFlashcard } from '../artifacts/fsrs.ts'
import { addAttempt, saveArtifact, updateArtifact } from '../artifacts/store.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'
import { reviewDigest, reviewHistory, reviewHistoryText } from './review-history.ts'
import { corvusTools, createToolContext } from './tools.ts'

const question = (prompt: string, answer = 0) => ({
  prompt,
  choices: ['fork', 'vfork', 'exec'],
  answer,
  explanation: 'Because.',
  citations: ['book:ch24/01-fork.md#b1a2b3c'],
})

function makeQuiz(db: DatabaseSync, prompts: string[], notebookId = 'default'): string {
  return saveArtifact(db, {
    kind: 'quiz',
    title: 'Processes',
    scope: { query: 'processes' },
    model: null,
    notebookId,
    threadId: null,
    provenance: [],
    payload: { questions: prompts.map((p) => question(p)) },
  })
}

function makeDeck(db: DatabaseSync, fronts: string[]): string {
  return saveArtifact(db, {
    kind: 'flashcards',
    title: 'File I/O',
    scope: { query: 'file io' },
    model: null,
    notebookId: 'default',
    threadId: null,
    provenance: [],
    payload: {
      cards: fronts.map((front, i) => ({
        front,
        back: `back ${i}`,
        citations: ['book:ch05/02-open.md#bdead01'],
        ...(i === 0 ? { studyLogIds: ['0badcafe'] } : {}),
      })),
    },
  })
}

describe('reviewHistory', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = openMemoryDb()
  })

  afterEach(() => {
    db.close()
  })

  it('says when there is nothing to review or nothing answered yet', () => {
    expect(reviewHistoryText(reviewHistory(db, 'default'), 10, null)).toBe(
      'No quizzes or flashcard decks here yet.',
    )
    expect(reviewDigest(db, 'default')).toBeNull()

    makeQuiz(db, ['Q one'])
    const text = reviewHistoryText(reviewHistory(db, 'default'), 10, null)
    expect(text).toContain('Review history: 1 quiz (0 recorded attempts).')
    expect(text).toContain('Nothing has been answered or reviewed yet.')
    expect(reviewDigest(db, 'default')).toContain('Nothing answered or reviewed yet.')
  })

  it('ranks quiz questions missed on the latest attempt first and shows what was picked', () => {
    const id = makeQuiz(db, ['Which call copies the parent?', 'Which call shares memory?', 'Easy'])
    addAttempt(db, id, [1, 0, 0])
    addAttempt(db, id, [0, 0, 0])
    addAttempt(db, id, [2, null, 0])

    const history = reviewHistory(db, 'default')
    expect(history.items.map((i) => [i.index, i.misses, i.tries, i.latestMissed])).toEqual([
      [0, 2, 3, true],
      [1, 1, 3, true],
    ])
    const text = reviewHistoryText(history, 10, null)
    expect(text).toContain('2 items missed at least once, shakiest first.')
    expect(text).toContain(`- Quiz "Processes" [${id}] Q1: "Which call copies the parent?"`)
    expect(text).toContain('missed in 2 of 3 attempts; last tried ')
    expect(text).toContain('latest: picked "exec"; answer "fork"')
    expect(text).toContain(`latest: said they didn't know; answer "fork"`)
    expect(text).toContain('cites: book:ch24/01-fork.md#b1a2b3c')
    expect(text).not.toContain('Easy')
  })

  it('separates items that were missed before but right on the latest try', () => {
    const id = makeQuiz(db, ['Recovered', 'Still wrong'])
    addAttempt(db, id, [1, 1])
    addAttempt(db, id, [0, 1])

    const text = reviewHistoryText(reviewHistory(db, 'default'), 10, null)
    const missing = text.indexOf('Missed on the latest try:')
    const recovered = text.indexOf('Missed before, right on the latest try:')
    expect(missing).toBeGreaterThan(-1)
    expect(recovered).toBeGreaterThan(missing)
    expect(text.indexOf('Still wrong')).toBeLessThan(recovered)
    expect(text.indexOf('"Recovered"')).toBeGreaterThan(recovered)
  })

  it('shows confidence: confident misses, lucky guesses and how sure answers turned out', () => {
    const id = makeQuiz(db, ['Sure but wrong', 'Guessed right', 'Known'])
    addAttempt(db, id, [1, 0, 0], ['sure', 'guess', 'sure'])

    const history = reviewHistory(db, 'default')
    expect(history.items.map((i) => [i.index, i.latestMissed, i.latestGuessed])).toEqual([
      [0, true, false],
      [1, false, true],
    ])
    const text = reviewHistoryText(history, 10, null)
    expect(text).toContain(
      'Confidence the learner gave quiz answers: sure 2 (1 right), a guess 1 (1 right); 1 confident miss.',
    )
    expect(text).toContain('1 item missed at least once and 1 only guessed right, shakiest first.')
    expect(text).toContain('latest: picked "vfork"; marked sure (a confident miss); answer "fork"')
    const guessed = text.indexOf('Right on the latest try, but marked as a guess (not known yet):')
    expect(guessed).toBeGreaterThan(text.indexOf('Missed on the latest try:'))
    expect(text.indexOf('"Guessed right"')).toBeGreaterThan(guessed)
    expect(text).toContain('never missed in 1 attempt')
    expect(text).toContain('latest: right, but marked as a guess; answer "fork"')
    expect(text).not.toContain('"Known"')

    const digest = reviewDigest(db, 'default')
    expect(digest).toContain('1 item missed on the latest try, 1 missed at least once')
    expect(digest).toContain('1 confident miss')
  })

  it('shows what the learner wrote before the choices on a miss or a lucky guess', () => {
    const id = makeQuiz(db, ['Wrote then missed', 'Wrote then guessed', 'Wrote and knew'])
    addAttempt(
      db,
      id,
      [1, 0, 0],
      [null, 'guess', null],
      ['  it copies\nthe parent ', 'no idea', 'fork'],
    )

    const text = reviewHistoryText(reviewHistory(db, 'default'), 10, null)
    expect(text).toContain(
      'latest: wrote "it copies the parent" before the choices; picked "vfork"; answer "fork"',
    )
    expect(text).toContain(
      'latest: wrote "no idea" before the choices; right, but marked as a guess; answer "fork"',
    )
    expect(text).not.toContain('"Wrote and knew"')
  })

  it('drops a lucky guess once a later attempt is right without guessing', () => {
    const id = makeQuiz(db, ['Guessed first'])
    addAttempt(db, id, [0], ['guess'])
    addAttempt(db, id, [0], ['sure'])
    expect(reviewHistory(db, 'default').items).toEqual([])
  })

  it('ignores attempts saved against an earlier revision of a quiz', () => {
    const id = makeQuiz(db, ['Old question'])
    addAttempt(db, id, [2])
    updateArtifact(db, id, {
      kind: 'quiz',
      title: 'Processes',
      scope: { query: 'processes' },
      model: null,
      threadId: null,
      provenance: [],
      payload: { questions: [question('New question')] },
    })
    const history = reviewHistory(db, 'default')
    expect(history.quizAttempts).toBe(0)
    expect(history.items).toEqual([])
  })

  it('counts flashcard practice misses and spaced-review lapses', () => {
    const id = makeDeck(db, ['What does O_APPEND guarantee?', 'Known card'])
    addAttempt(db, id, [0, 1])
    const t0 = new Date('2026-12-01T10:00:00.000Z')
    reviewFlashcard(db, id, 0, 'easy', t0)
    const lapse = new Date('2026-12-30T10:00:00.000Z')
    reviewFlashcard(db, id, 0, 'again', lapse)

    const history = reviewHistory(db, 'default', { now: new Date('2026-12-31T10:00:00.000Z') })
    expect(history.decks).toBe(1)
    expect(history.items).toHaveLength(1)
    const [card] = history.items
    expect(card).toMatchObject({ index: 0, misses: 2, lapses: 1, tries: 3, dueNow: true })

    const text = reviewHistoryText(history, 10, null)
    expect(text).toContain(`- Deck "File I/O" [${id}] card 1: "What does O_APPEND guarantee?"`)
    expect(text).toContain('missed 2 times over 3 reviews, forgotten 1 time in spaced review')
    expect(text).toContain('study log: [0badcafe]')
  })

  it('treats a card recalled in spaced review after a practice miss as recovered', () => {
    const id = makeDeck(db, ['Card'])
    addAttempt(db, id, [0])
    reviewFlashcard(db, id, 0, 'easy', new Date(Date.now() + 60_000))
    const [card] = reviewHistory(db, 'default').items
    expect(card).toMatchObject({ misses: 1, latestMissed: false })
  })

  it("reads a learning card's last rating from the review log", () => {
    const id = makeDeck(db, ['Card'])
    reviewFlashcard(db, id, 0, 'again', new Date('2026-12-01T10:00:00.000Z'))
    const history = reviewHistory(db, 'default', { now: new Date('2026-12-01T10:00:30.000Z') })
    expect(history.items).toHaveLength(1)
    expect(history.items[0]).toMatchObject({ misses: 1, lapses: 0, latestMissed: true })
    expect(reviewHistoryText(history, 10, null)).toContain('latest: rated "again" in spaced review')
  })

  it('caps the list and summarises it for the digest', () => {
    const id = makeQuiz(db, ['A', 'B', 'C'])
    addAttempt(db, id, [1, 1, 1])
    const text = reviewHistoryText(reviewHistory(db, 'default'), 2, null)
    expect(text).toContain('3 items missed at least once, 2 shown, shakiest first.')
    expect(reviewDigest(db, 'default')).toBe(
      '## Review\n1 quiz (1 recorded attempt).\n3 items missed on the latest try, 3 missed at least once; list_review_history shows them.',
    )
  })
  it('sums up each studied deck: stages, retention and what comes due', () => {
    const id = makeDeck(
      db,
      Array.from({ length: 12 }, (_, i) => `Card ${i + 1}`),
    )
    makeDeck(db, ['Untouched'])
    const start = new Date('2026-12-01T10:00:00.000Z')
    for (let i = 0; i < 11; i++) reviewFlashcard(db, id, i, 'easy', start)
    const back = new Date('2026-12-28T10:00:00.000Z')
    for (let i = 0; i < 11; i++) reviewFlashcard(db, id, i, i < 3 ? 'again' : 'good', back)
    const now = new Date('2026-12-28T12:00:00.000Z')

    const text = reviewHistoryText(reviewHistory(db, 'default', { now }), 10, null)
    expect(text).toContain('Flashcard decks in spaced review:')
    expect(text).toContain(
      `- Deck "File I/O" [${id}]: 1 new, 3 learning, 0 young, 8 mature (interval 21+ days); ` +
        'remembered 8 of 11 reviews (73%) in the last 30 days, below the 90% the schedule aims for; ' +
        '3 due within 7 days',
    )
    expect(text.match(/- Deck "File I\/O"/g)).toHaveLength(4)
    expect(reviewDigest(db, 'default', now)).toContain(
      'Flashcards remembered in spaced review over the last 30 days: 73% of 11 reviews.',
    )
  })
})

describe('list_review_history tool', () => {
  it('filters to one artifact and rejects one from another notebook', async () => {
    const db = openMemoryDb()
    const mine = makeQuiz(db, ['Mine'])
    addAttempt(db, mine, [1])
    createNotebook(db, { name: 'Elsewhere', id: 'elsewhere' })
    const other = makeQuiz(db, ['Other'], 'elsewhere')
    const ctx = createToolContext(db, 'default')
    const tool = corvusTools.find((t) => t.name === 'list_review_history')
    if (!tool) throw new Error('list_review_history is not registered')

    expect(await tool.run(ctx, { artifact: mine })).toContain('"Mine"')
    await expect(tool.run(ctx, { artifact: other })).rejects.toThrow(/no quiz or deck/)
    db.close()
  })

  it("dates the last try on the learner's clock, not UTC", async () => {
    const db = openMemoryDb()
    const id = makeQuiz(db, ['Which call copies the parent?'])
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // 8 PM on Monday in Los Angeles, already Tuesday in UTC and Tokyo.
      vi.setSystemTime(new Date('2026-12-15T04:00:00Z'))
      addAttempt(db, id, [1])
    } finally {
      vi.useRealTimers()
    }
    const tool = corvusTools.find((t) => t.name === 'list_review_history')
    if (!tool) throw new Error('list_review_history is not registered')
    const inZone = (timeZone: string) =>
      tool.run(createToolContext(db, 'default', { threadId: null, model: null, timeZone }), {})

    expect(await inZone('America/Los_Angeles')).toContain('last tried 2026-12-14')
    expect(await inZone('Asia/Tokyo')).toContain('last tried 2026-12-15')
    db.close()
  })
})
