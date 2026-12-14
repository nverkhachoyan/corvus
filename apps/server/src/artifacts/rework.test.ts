import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Flashcard } from '@corvus/shared/artifacts'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import {
  getCardSchedule,
  getDeckReviewLog,
  ReviewUndoConflictError,
  reviewFlashcard,
  undoFlashcardReview,
} from './fsrs.ts'
import { reworkFlashcard } from './rework.ts'
import { saveGenerated } from './save.ts'
import { getArtifact } from './store.ts'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const ORIGIN = { notebookId: 'default', threadId: null, model: 'test-model' }

const card = (front: string, citations = ['notes:inode.md#L3-L4']): Flashcard => ({
  front,
  back: `${front} back`,
  citations,
})

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-rework-')
  tempDirs.push(dir)
  await writeFile(join(dir, 'inode.md'), '# Inodes\n\nAn inode stores metadata.\nNot the name.\n')
  await writeFile(join(dir, 'dir.md'), '# Directories\n\nA directory maps names to inodes.\n')
  await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir })
  const load = (id: string) => loadSource(db, id)
  const saved = await saveGenerated(
    db,
    load,
    {
      kind: 'flashcards',
      title: 'Inodes',
      scope: { query: 'inodes' },
      payload: {
        cards: [card('What is an inode?'), card('Inode and name', ['notes:inode.md#L4'])],
      },
    },
    ORIGIN,
  )
  if (!saved.ok) throw new Error(saved.errors.join('\n'))
  return { db, load, deckId: saved.id }
}

function cardsOf(db: ReturnType<typeof openMemoryDb>, id: string): Flashcard[] {
  const deck = getArtifact(db, id)
  if (deck?.kind !== 'flashcards') throw new Error('not a deck')
  return deck.payload.cards
}

describe('reworkFlashcard', () => {
  it('rewrites one card in place, keeps its schedule and log, and restarts its lapses', async () => {
    const { db, load, deckId } = await setup()
    const t0 = new Date('2026-12-01T10:00:00Z')
    reviewFlashcard(db, deckId, 1, 'easy', t0)
    reviewFlashcard(db, deckId, 1, 'again', new Date('2026-12-05T10:00:00Z'))
    reviewFlashcard(db, deckId, 0, 'good', t0)
    const before = getCardSchedule(db, deckId, 1, t0)
    expect(before.lapses).toBe(1)

    const result = await reworkFlashcard(
      db,
      load,
      {
        deckId,
        cardIndex: 1,
        card: card('Where is a file name kept?', ['notes:dir.md#L3']),
        added: [],
      },
      ORIGIN,
      new Date('2026-12-06T10:00:00Z'),
    )
    expect(result).toMatchObject({ ok: true, title: 'Inodes', cardCount: 2, lapsesBefore: 1 })

    const cards = cardsOf(db, deckId)
    expect(cards[0]?.front).toBe('What is an inode?')
    expect(cards[1]).toEqual({
      front: 'Where is a file name kept?',
      back: 'Where is a file name kept? back',
      citations: ['notes:dir.md#L3'],
    })
    const after = getCardSchedule(db, deckId, 1, t0)
    expect(after).toMatchObject({
      reps: before.reps,
      stability: before.stability,
      dueAt: before.dueAt,
      lapses: 0,
    })
    expect(
      getDeckReviewLog(db, deckId)
        .get(1)
        ?.map((r) => r.rating),
    ).toEqual(['easy', 'again'])
    const deck = getArtifact(db, deckId)
    expect(deck?.revision).toBe(1)
    expect(deck?.updatedAt).toBe('2026-12-06T10:00:00.000Z')
    expect(deck?.provenance.map((p) => p.path).sort()).toEqual(['dir.md', 'inode.md'])
  })

  it('adds split-off cards at the end as new cards and bumps the revision', async () => {
    const { db, load, deckId } = await setup()
    reviewFlashcard(db, deckId, 0, 'again')
    const result = await reworkFlashcard(
      db,
      load,
      {
        deckId,
        cardIndex: 0,
        card: card('What does an inode store?'),
        added: [card('What does an inode not store?'), card('What maps names?', ['notes:dir.md'])],
      },
      ORIGIN,
    )
    expect(result).toMatchObject({ ok: true, cardCount: 4, addedFrom: 2 })
    expect(cardsOf(db, deckId).map((c) => c.front)).toEqual([
      'What does an inode store?',
      'Inode and name',
      'What does an inode not store?',
      'What maps names?',
    ])
    expect(getArtifact(db, deckId)?.revision).toBe(2)
    expect(getCardSchedule(db, deckId, 2).reps).toBe(0)
    expect(getCardSchedule(db, deckId, 0).reps).toBe(1)
  })

  it('refuses other notebooks, quizzes, bad card numbers, bad refs and overfull decks', async () => {
    const { db, load, deckId } = await setup()
    createNotebook(db, { id: 'other', name: 'Other' })
    const base = { deckId, cardIndex: 0, card: card('New'), added: [] }

    const elsewhere = await reworkFlashcard(db, load, base, { ...ORIGIN, notebookId: 'other' })
    expect(elsewhere).toEqual({
      ok: false,
      errors: [`deck: ${deckId} is not a flashcard deck in this notebook`],
    })
    const outOfRange = await reworkFlashcard(db, load, { ...base, cardIndex: 2 }, ORIGIN)
    expect(outOfRange).toEqual({ ok: false, errors: ['card: the deck has cards 1 to 2, not 3'] })
    const badRef = await reworkFlashcard(
      db,
      load,
      { ...base, card: card('New', ['notes:missing.md']) },
      ORIGIN,
    )
    expect(badRef.ok).toBe(false)
    const tooMany = await reworkFlashcard(
      db,
      load,
      { ...base, added: Array.from({ length: 39 }, (_, i) => card(`c${i}`)) },
      ORIGIN,
    )
    expect(tooMany).toMatchObject({ ok: false, errors: [expect.stringMatching(/at most 40/)] })

    const quiz = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Q',
        scope: {},
        payload: {
          questions: [
            {
              prompt: 'p',
              choices: ['a', 'b'],
              answer: 0,
              explanation: 'e',
              citations: ['notes:inode.md#L3'],
            },
          ],
        },
      },
      ORIGIN,
    )
    if (!quiz.ok) throw new Error('quiz not saved')
    const onQuiz = await reworkFlashcard(db, load, { ...base, deckId: quiz.id }, ORIGIN)
    expect(onQuiz).toEqual({
      ok: false,
      errors: [`deck: ${quiz.id} is a quiz, not a flashcard deck`],
    })
    expect(cardsOf(db, deckId)[0]?.front).toBe('What is an inode?')
  })

  it("won't undo a rating given before the rework, but undoes one after it", async () => {
    const { db, load, deckId } = await setup()
    reviewFlashcard(db, deckId, 0, 'easy', new Date('2026-11-20T10:00:00Z'))
    const old = reviewFlashcard(db, deckId, 0, 'again', new Date('2026-12-01T10:00:00Z'))
    await reworkFlashcard(
      db,
      load,
      { deckId, cardIndex: 0, card: card('Reworded'), added: [] },
      ORIGIN,
      new Date('2026-12-02T10:00:00Z'),
    )
    expect(() => undoFlashcardReview(db, deckId, 0, old.reviewId)).toThrow(ReviewUndoConflictError)
    expect(getCardSchedule(db, deckId, 0).lapses).toBe(0)

    const reps = getCardSchedule(db, deckId, 0).reps
    const fresh = reviewFlashcard(db, deckId, 0, 'good', new Date('2026-12-03T10:00:00Z'))
    expect(getCardSchedule(db, deckId, 0).reps).toBe(reps + 1)
    undoFlashcardReview(db, deckId, 0, fresh.reviewId)
    expect(getCardSchedule(db, deckId, 0)).toMatchObject({ reps, lapses: 0 })
  })
})

describe('rework_flashcard tool', () => {
  it('reports what changed, with card numbers from 1', async () => {
    const { db, deckId } = await setup()
    reviewFlashcard(db, deckId, 1, 'easy', new Date('2026-11-20T10:00:00Z'))
    reviewFlashcard(db, deckId, 1, 'again', new Date('2026-12-01T10:00:00Z'))
    const tool = corvusTools.find((t) => t.name === 'rework_flashcard')
    if (!tool) throw new Error('rework_flashcard is not registered')
    const out = await tool.run(createToolContext(db, 'default'), {
      deck: deckId,
      card: 2,
      front: 'Where does a file name live?',
      back: 'In a directory entry.',
      citations: ['notes:dir.md#L3'],
      add: [card('Is a name part of an inode?')],
    })
    expect(out).toBe(
      `Reworked card 2 of "Inodes" (id ${deckId}). It keeps its schedule and review history. ` +
        'Its forgotten count starts again from 0 (was 1). Added 1 card at the end (card 3), ' +
        'new to spaced review.',
    )
    await expect(
      tool.run(createToolContext(db, 'default'), {
        deck: deckId,
        card: 9,
        front: 'x',
        back: 'y',
        citations: ['notes:dir.md'],
      }),
    ).rejects.toThrow(/cards 1 to 3, not 9/)
  })
})
