import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { QuizQuestion } from '@corvus/shared/artifacts'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { getCardSchedule, reviewFlashcard } from './fsrs.ts'
import {
  addMissedCards,
  getMissedCards,
  missedDeckTitle,
  missedQuestionCard,
} from './missed-cards.ts'
import { saveGenerated } from './save.ts'
import { deleteArtifact, getArtifact, listArtifacts } from './store.ts'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const question = (prompt: string, citation = 'notes:inode.md#L3'): QuizQuestion => ({
  prompt,
  choices: ['A directory', 'An inode', 'A superblock'],
  answer: 1,
  explanation: `Because ${prompt}`,
  citations: [citation],
})

const QUESTIONS = [
  question('What stores a file’s metadata?'),
  question('Where do names live?', 'notes:dir.md#L3'),
  question('Which of the following holds the block map?'),
]

async function setup(questions: QuizQuestion[] = QUESTIONS) {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-missed-')
  tempDirs.push(dir)
  await writeFile(join(dir, 'inode.md'), '# Inodes\n\nAn inode stores metadata.\n')
  await writeFile(join(dir, 'dir.md'), '# Directories\n\nA directory maps names.\n')
  await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir })
  const load = (id: string) => loadSource(db, id)
  const saved = await saveGenerated(
    db,
    load,
    { kind: 'quiz', title: 'Inodes', scope: { query: 'inodes' }, payload: { questions } },
    { notebookId: 'default', threadId: null, model: 'test-model' },
  )
  if (!saved.ok) throw new Error(saved.errors.join('\n'))
  return { db, load, quizId: saved.id }
}

function quizOf(db: ReturnType<typeof openMemoryDb>, id: string) {
  const quiz = getArtifact(db, id)
  if (quiz?.kind !== 'quiz') throw new Error('not a quiz')
  return quiz
}

function deckOf(db: ReturnType<typeof openMemoryDb>, id: string) {
  const deck = getArtifact(db, id)
  if (deck?.kind !== 'flashcards') throw new Error('not a deck')
  return deck
}

describe('missedQuestionCard', () => {
  it('asks the question and answers with the right choice and the explanation', () => {
    expect(
      missedQuestionCard({ ...question('What stores metadata?'), studyLogIds: ['abcd1234'] }),
    ).toEqual({
      front: 'What stores metadata?',
      back: '**An inode**\n\nBecause What stores metadata?',
      citations: ['notes:inode.md#L3'],
      studyLogIds: ['abcd1234'],
    })
  })

  it('lists the choices when the question points at them', () => {
    for (const prompt of [
      'Which of the following holds the block map?',
      'Which of these is a journal?',
      'Which is NOT kept in an inode?',
      'All are inode fields EXCEPT',
      'Which is **not** kept in an inode?',
    ]) {
      expect(missedQuestionCard(question(prompt)).front).toBe(
        `${prompt}\n\n- A directory\n- An inode\n- A superblock`,
      )
    }
    expect(missedQuestionCard(question('Why does a rename not move data?')).front).toBe(
      'Why does a rename not move data?',
    )
  })

  it('keeps deck titles within the title limit', () => {
    expect(missedDeckTitle('Inodes')).toBe('Missed: Inodes')
    const long = missedDeckTitle('x'.repeat(200))
    expect(long).toHaveLength(120)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('addMissedCards', () => {
  it('makes one deck per quiz and appends later misses without duplicates', async () => {
    const { db, quizId } = await setup()
    expect(getMissedCards(db, quizOf(db, quizId))).toEqual({ deck: null, questions: [] })

    const first = addMissedCards(db, quizId, [2, 0, 2])
    if (!first.ok) throw new Error(first.error)
    expect(first.added).toBe(2)
    expect(first.missed.questions).toEqual([0, 2])
    const deckId = first.missed.deck?.id ?? ''
    const deck = deckOf(db, deckId)
    expect(deck).toMatchObject({ title: 'Missed: Inodes', model: 'test-model' })
    expect(deck.scope).toEqual({ query: 'inodes' })
    expect(deck.payload.cards.map((c) => c.front)).toEqual([
      'What stores a file’s metadata?',
      'Which of the following holds the block map?\n\n- A directory\n- An inode\n- A superblock',
    ])
    expect(deck.provenance.map((p) => p.path)).toEqual(['inode.md'])

    reviewFlashcard(db, deckId, 0, 'good', new Date('2026-12-14T10:00:00Z'))
    const at = new Date('2026-12-14T11:00:00Z')
    const before = getCardSchedule(db, deckId, 0, at)

    const again = addMissedCards(db, quizId, [0, 1])
    if (!again.ok) throw new Error(again.error)
    expect(again.added).toBe(1)
    expect(again.missed).toMatchObject({
      deck: { id: deckId, cardCount: 3 },
      questions: [0, 1, 2],
    })
    const grown = deckOf(db, deckId)
    expect(grown.payload.cards[2]?.front).toBe('Where do names live?')
    expect(grown.provenance.map((p) => p.path).sort()).toEqual(['dir.md', 'inode.md'])
    expect(getCardSchedule(db, deckId, 0, at)).toEqual(before)

    const noop = addMissedCards(db, quizId, [1])
    expect(noop.ok && noop.added).toBe(0)
    expect(listArtifacts(db, 'default').filter((a) => a.kind === 'flashcards')).toHaveLength(1)
  })

  it('links a question whose card is already in the deck instead of adding it twice', async () => {
    const { db, load, quizId } = await setup()
    const first = addMissedCards(db, quizId, [0])
    if (!first.ok) throw new Error(first.error)
    const regenerated = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Inodes',
        scope: { query: 'inodes' },
        payload: { questions: [QUESTIONS[1] ?? question('x'), QUESTIONS[0] ?? question('y')] },
        replaces: quizId,
      },
      { notebookId: 'default', threadId: null, model: 'test-model' },
    )
    if (!regenerated.ok) throw new Error(regenerated.errors.join('\n'))
    expect(getMissedCards(db, quizOf(db, quizId)).questions).toEqual([])

    const after = addMissedCards(db, quizId, [1])
    if (!after.ok) throw new Error(after.error)
    expect(after.added).toBe(0)
    expect(after.missed).toMatchObject({ deck: { cardCount: 1 }, questions: [1] })
  })

  it('starts a new deck after the old one is deleted and keeps the deck when the quiz goes', async () => {
    const { db, quizId } = await setup()
    const first = addMissedCards(db, quizId, [0])
    if (!first.ok) throw new Error(first.error)
    deleteArtifact(db, first.missed.deck?.id ?? '')
    expect(getMissedCards(db, quizOf(db, quizId))).toEqual({ deck: null, questions: [] })

    const second = addMissedCards(db, quizId, [0])
    if (!second.ok) throw new Error(second.error)
    expect(second.added).toBe(1)
    const deckId = second.missed.deck?.id ?? ''
    expect(deckId).not.toBe(first.missed.deck?.id)

    deleteArtifact(db, quizId)
    expect(deckOf(db, deckId).payload.cards).toHaveLength(1)
    expect(db.prepare('SELECT COUNT(*) AS n FROM quiz_missed_cards').get()?.n).toBe(0)
  })

  it('refuses decks, unknown quizzes, bad indexes and a full deck', async () => {
    const { db, quizId } = await setup()
    expect(addMissedCards(db, 'nope', [0])).toMatchObject({ ok: false, status: 404 })
    expect(addMissedCards(db, quizId, [3])).toMatchObject({
      ok: false,
      status: 400,
      error: 'The quiz has questions 1 to 3, not 4',
    })
    const made = addMissedCards(db, quizId, [0])
    if (!made.ok) throw new Error(made.error)
    expect(addMissedCards(db, made.missed.deck?.id ?? '', [0])).toMatchObject({
      ok: false,
      status: 400,
    })

    const many = Array.from({ length: 20 }, (_, i) => question(`Question ${i}?`))
    const big = await setup(many)
    const full = addMissedCards(
      big.db,
      big.quizId,
      many.map((_, i) => i),
    )
    if (!full.ok) throw new Error(full.error)
    const extras = Array.from({ length: 40 }, (_, i) => ({
      front: `Extra ${i}`,
      back: 'b',
      citations: ['notes:inode.md#L3'],
    }))
    big.db
      .prepare('UPDATE artifacts SET payload_json = ? WHERE id = ?')
      .run(JSON.stringify({ cards: extras }), full.missed.deck?.id ?? '')
    big.db.prepare('DELETE FROM quiz_missed_cards WHERE question_index = 0').run()
    expect(addMissedCards(big.db, big.quizId, [0])).toMatchObject({ ok: false, status: 409 })
  })
})
