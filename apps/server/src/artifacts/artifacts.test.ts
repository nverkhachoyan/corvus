import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_TYPED_ANSWER, type QuizQuestion } from '@corvus/shared/artifacts'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { writeStudyLog } from '../study-log.ts'
import { checkCitations } from './citations.ts'
import { getCardSchedule, reviewFlashcard } from './fsrs.ts'
import { saveGenerated } from './save.ts'
import { quizQuestionSchema } from './schemas.ts'
import {
  addAttempt,
  deleteArtifact,
  getArtifact,
  listArtifacts,
  setArtifactModel,
} from './store.ts'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-gen-')
  await writeFile(join(dir, 'inode.md'), '# Inodes\n\nAn inode stores metadata.\nNot the name.\n')
  await writeFile(join(dir, 'stat.c'), 'int main(void) {\n  return 0;\n}\n')
  await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: dir })
  const load = (id: string) => loadSource(db, id)
  return { db, dir, load }
}

function question(overrides: Partial<QuizQuestion> = {}): QuizQuestion {
  return {
    prompt: 'What does an inode not store?',
    choices: ['Size', 'The file name', 'Owner'],
    answer: 1,
    explanation: 'Names live in directories.',
    citations: ['notes:inode.md#L3-L4'],
    ...overrides,
  }
}

describe('checkCitations', () => {
  it('normalizes refs and records one provenance entry per file', async () => {
    const { load } = await setup()
    const check = await checkCitations(
      ['notes:inode.md#L3-L4', 'notes:inode.md#L1', 'notes:stat.c'],
      load,
    )
    expect(check.errors).toEqual([])
    expect(check.normalized.get('notes:inode.md#L3-L4')).toBe('notes:inode.md#L3-4')
    expect(check.provenance.map((p) => p.path)).toEqual(['inode.md', 'stat.c'])
    expect(check.provenance[0]?.version).toMatch(/^(sha256:)?[0-9a-f]{16,}$/)
  })

  it('reports malformed refs, unknown sources, missing files and out-of-range lines', async () => {
    const { load } = await setup()
    const check = await checkCitations(
      ['nope', 'other:a.md', 'notes:missing.md', 'notes:inode.md#L4-9', 'notes:missing.md#L2'],
      load,
    )
    expect(check.errors).toHaveLength(5)
    expect(check.errors.join('\n')).toMatch(/missing ':'/)
    expect(check.errors.join('\n')).toMatch(/Unknown source: other/)
    expect(check.errors.join('\n')).toMatch(/missing\.md: file not found/)
    expect(check.errors.join('\n')).toMatch(/past the end of the file \(4 lines\)/)
    expect(check.provenance.map((p) => p.path)).toEqual(['inode.md'])
  })
})

describe('quiz question schema', () => {
  it('rejects an answer index outside the choices and duplicate choices', () => {
    expect(quizQuestionSchema.safeParse(question({ answer: 3 })).success).toBe(false)
    expect(quizQuestionSchema.safeParse(question({ choices: ['A', 'A '] })).success).toBe(false)
    expect(quizQuestionSchema.safeParse(question({ citations: [] })).success).toBe(false)
    expect(quizQuestionSchema.safeParse(question()).success).toBe(true)
  })
})

describe('saveGenerated and the artifact store', () => {
  it('stores a quiz with normalized citations, provenance and origin', async () => {
    const { db, load } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    const result = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: ' Inodes ',
        scope: { refs: ['notes:inode.md'] },
        payload: { questions: [question(), question({ citations: ['notes:stat.c#L2'] })] },
      },
      { notebookId: 'default', threadId: thread.id, model: 'haiku' },
    )
    if (!result.ok) throw new Error(result.errors.join('\n'))

    const artifact = getArtifact(db, result.id)
    expect(artifact?.kind).toBe('quiz')
    expect(artifact?.title).toBe('Inodes')
    expect(artifact?.model).toBe('haiku')
    expect(artifact?.threadId).toBe(thread.id)
    expect(artifact?.provenance.map((p) => p.path)).toEqual(['inode.md', 'stat.c'])
    if (artifact?.kind !== 'quiz') throw new Error('expected quiz')
    expect(artifact.payload.questions[0]?.citations).toEqual(['notes:inode.md#L3-4'])

    const [summary] = listArtifacts(db, 'default')
    expect(summary).toMatchObject({ id: result.id, itemCount: 2, files: 2, attemptCount: 0 })
    expect(summary?.lastScore).toBeNull()

    expect(setArtifactModel(db, thread.id, artifact.createdAt, 'claude-haiku-5-5')).toBe(1)
    expect(getArtifact(db, result.id)?.model).toBe('claude-haiku-5-5')

    deleteThread(db, thread.id)
    expect(getArtifact(db, result.id)?.threadId).toBeNull()
  })

  it('stores nothing when a citation is bad', async () => {
    const { db, load } = await setup()
    const result = await saveGenerated(
      db,
      load,
      {
        kind: 'flashcards',
        title: 'Cards',
        scope: {},
        payload: { cards: [{ front: 'f', back: 'b', citations: ['notes:inode.md#L90'] }] },
      },
      { notebookId: 'default', threadId: null, model: null },
    )
    expect(result.ok).toBe(false)
    expect(listArtifacts(db, 'default')).toEqual([])
  })

  it("keeps study log ids only when they are entries in the artifact's notebook", async () => {
    const { db, load } = await setup()
    createNotebook(db, { id: 'other', name: 'Other' })
    const opts = { loadSource: load, threadId: null, requireRefs: false, dedupe: false }
    const ids: string[] = []
    for (const notebookId of ['default', 'other']) {
      const written = await writeStudyLog(
        db,
        notebookId,
        [{ kind: 'misconception', title: 'Thinks the inode holds the name', status: 'open' }],
        opts,
      )
      if (!written.ok) throw new Error(written.errors.join('\n'))
      ids.push(written.changes[0]?.entry.id ?? '')
    }
    const [mine, theirs] = ids
    const save = (studyLogIds: string[]) =>
      saveGenerated(
        db,
        load,
        {
          kind: 'quiz',
          title: 'Q',
          scope: {},
          payload: { questions: [question({ studyLogIds })] },
        },
        { notebookId: 'default', threadId: null, model: null },
      )

    const bad = await save([mine ?? '', theirs ?? '', 'deadbeef'])
    expect(bad).toEqual({
      ok: false,
      errors: [
        `studyLogIds: ${theirs} is not an entry in this notebook's study log`,
        "studyLogIds: deadbeef is not an entry in this notebook's study log",
      ],
    })
    expect(listArtifacts(db, 'default')).toEqual([])

    const good = await save([mine ?? ''])
    if (!good.ok) throw new Error(good.errors.join('\n'))
    const artifact = getArtifact(db, good.id)
    if (artifact?.kind !== 'quiz') throw new Error('expected quiz')
    expect(artifact.payload.questions[0]?.studyLogIds).toEqual([mine])
  })

  it('scores quiz attempts and refuses bad ones', async () => {
    const { db, load } = await setup()
    const result = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Q',
        scope: {},
        payload: { questions: [question(), question({ answer: 0 })] },
      },
      { notebookId: 'default', threadId: null, model: null },
    )
    if (!result.ok) throw new Error('save failed')
    expect(getArtifact(db, result.id)?.model).toBe('unknown')

    const first = addAttempt(db, result.id, [1, null])
    expect(first.score).toBe(0.5)
    const second = addAttempt(db, result.id, [1, 0])
    expect(second.score).toBe(1)
    expect(() => addAttempt(db, result.id, [1])).toThrow(/Expected 2 answers/)
    expect(() => addAttempt(db, result.id, [7, 0])).toThrow(/not a valid choice/)

    const artifact = getArtifact(db, result.id)
    expect(artifact?.attempts.map((a) => a.score)).toEqual([1, 0.5])
    expect(listArtifacts(db, 'default')[0]).toMatchObject({ attemptCount: 2, lastScore: 1 })

    const rated = addAttempt(db, result.id, [1, null], ['sure', null])
    expect(rated.confidence).toEqual(['sure', null])
    expect(addAttempt(db, result.id, [1, 0], [null, null])).not.toHaveProperty('confidence')
    expect(() => addAttempt(db, result.id, [1, 0], ['sure'])).toThrow(/2 confidence ratings/)
    expect(() => addAttempt(db, result.id, [1, null], [null, 'guess'])).toThrow(/skipped/)
    expect(getArtifact(db, result.id)?.attempts.map((a) => a.confidence ?? 'none')).toEqual([
      'none',
      ['sure', null],
      'none',
      'none',
    ])

    const written = addAttempt(db, result.id, [0, null], undefined, ['  forks it \n', '   '])
    expect(written.typed).toEqual(['forks it', null])
    expect(getArtifact(db, result.id)?.attempts[0]?.typed).toEqual(['forks it', null])
    expect(addAttempt(db, result.id, [0, 0], undefined, [' ', null])).not.toHaveProperty('typed')
    expect(() => addAttempt(db, result.id, [0, 0], undefined, ['one'])).toThrow(/2 written answers/)
    expect(() =>
      addAttempt(db, result.id, [0, 0], undefined, ['x'.repeat(MAX_TYPED_ANSWER + 1), null]),
    ).toThrow(/longer than/)

    expect(deleteArtifact(db, result.id)).toBe(true)
    expect(db.prepare('SELECT COUNT(*) AS n FROM attempts').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM provenance').get()).toEqual({ n: 0 })
  })

  it('scores a pass through a deck from known and again ratings', async () => {
    const { db, load } = await setup()
    const card = { front: 'f', back: 'b', citations: ['notes:inode.md#L3-L4'] }
    const result = await saveGenerated(
      db,
      load,
      { kind: 'flashcards', title: 'D', scope: {}, payload: { cards: [card, card, card, card] } },
      { notebookId: 'default', threadId: null, model: null },
    )
    if (!result.ok) throw new Error('save failed')

    expect(addAttempt(db, result.id, [1, 0, 1, null]).score).toBe(0.5)
    expect(() => addAttempt(db, result.id, [1])).toThrow(/Expected 4 ratings/)
    expect(() => addAttempt(db, result.id, [2, 0, 0, 0])).toThrow(/must be 0 or 1/)
    expect(() => addAttempt(db, result.id, [1, 0, 1, 1], ['sure', null, null, null])).toThrow(
      /Only quiz answers/,
    )
    expect(listArtifacts(db, 'default')[0]).toMatchObject({ attemptCount: 1, lastScore: 0.5 })
  })

  it('regenerates a quiz in place while preserving attempts and updating provenance', async () => {
    const { db, dir, load } = await setup()
    const thread1 = createThread(db, { notebookId: 'default' })
    const thread2 = createThread(db, { notebookId: 'default' })
    const initial = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Inodes v1',
        scope: { refs: ['notes:inode.md'] },
        payload: { questions: [question(), question({ answer: 0 })] },
      },
      { notebookId: 'default', threadId: thread1.id, model: 'sonnet' },
    )
    if (!initial.ok) throw new Error(initial.errors.join('\n'))
    const oldVersion = initial.provenance[0]?.version

    const firstAttempt = addAttempt(db, initial.id, [1, 1])
    expect(firstAttempt.score).toBe(0.5)
    expect(firstAttempt.revision).toBe(1)

    // Modify the source file on disk, then regenerate in place with a different question count.
    await writeFile(
      join(dir, 'inode.md'),
      '# Inodes\n\nAn inode stores metadata and block pointers.\nDirectories map names to inodes.\n',
    )
    const regenStartedAt = new Date().toISOString()
    const updated = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Inodes v2',
        scope: { refs: ['notes:inode.md', 'notes:stat.c'] },
        payload: {
          questions: [
            question({ prompt: 'Updated Q1?' }),
            question({ prompt: 'Updated Q2?', citations: ['notes:stat.c#L1-3'] }),
            question({ prompt: 'Updated Q3?', answer: 0 }),
          ],
        },
        replaces: initial.id,
      },
      { notebookId: 'default', threadId: thread2.id, model: 'haiku' },
    )
    if (!updated.ok) throw new Error(updated.errors.join('\n'))
    expect(updated.id).toBe(initial.id)
    expect(updated.replaced).toBe(true)

    const artifact = getArtifact(db, initial.id)
    expect(artifact?.title).toBe('Inodes v2')
    expect(artifact?.revision).toBe(2)
    expect(artifact?.updatedAt).toBeTruthy()
    expect(artifact?.threadId).toBe(thread2.id)
    expect(artifact?.itemCount).toBe(3)
    expect(artifact?.provenance.find((p) => p.path === 'inode.md')?.version).not.toBe(oldVersion)
    expect(artifact?.provenance.map((p) => p.path)).toEqual(['inode.md', 'stat.c'])

    // Past attempt is preserved with its original revision and score.
    expect(artifact?.attempts).toHaveLength(1)
    expect(artifact?.attempts[0]).toMatchObject({ id: firstAttempt.id, score: 0.5, revision: 1 })

    // New attempt records revision 2 alongside the preserved revision 1 attempt.
    const secondAttempt = addAttempt(db, initial.id, [1, 1, 0])
    expect(secondAttempt.score).toBe(1)
    expect(secondAttempt.revision).toBe(2)
    expect(getArtifact(db, initial.id)?.attempts.map((a) => [a.revision, a.score])).toEqual([
      [2, 1],
      [1, 0.5],
    ])

    // setArtifactModel updates regenerated artifacts via updated_at.
    expect(setArtifactModel(db, thread2.id, regenStartedAt, 'claude-opus-5-5')).toBe(1)
    expect(getArtifact(db, initial.id)?.model).toBe('claude-opus-5-5')
  })

  it('regenerates a flashcard deck in place while preserving attempts and FSRS schedules', async () => {
    const { db, dir, load } = await setup()
    const initial = await saveGenerated(
      db,
      load,
      {
        kind: 'flashcards',
        title: 'Inode cards',
        scope: { refs: ['notes:inode.md'] },
        payload: {
          cards: [
            {
              front: 'What does an inode store?',
              back: 'Metadata.',
              citations: ['notes:inode.md#L3'],
            },
            {
              front: 'Where do file names live?',
              back: 'In directories.',
              citations: ['notes:inode.md#L4'],
            },
            { front: 'Obsolete card', back: 'Removed later.', citations: ['notes:inode.md#L1'] },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'sonnet' },
    )
    if (!initial.ok) throw new Error(initial.errors.join('\n'))

    // Record a deck pass attempt and FSRS reviews for cards 0 and 1.
    addAttempt(db, initial.id, [1, 0, 1])
    const t0 = new Date('2026-12-05T12:00:00.000Z')
    const r0 = reviewFlashcard(db, initial.id, 0, 'easy', t0)
    const r1 = reviewFlashcard(db, initial.id, 1, 'good', t0)
    reviewFlashcard(db, initial.id, 2, 'easy', t0)

    await writeFile(
      join(dir, 'inode.md'),
      '# Inodes\n\nAn inode stores metadata and pointers.\nDirectory entries hold file names.\n',
    )
    const updated = await saveGenerated(
      db,
      load,
      {
        kind: 'flashcards',
        title: 'Inode cards (updated)',
        scope: { refs: ['notes:inode.md'] },
        payload: {
          cards: [
            // Card 1 moved to index 0 with slightly updated wording.
            {
              front: 'Where do file names live on disk?',
              back: 'Directory entries.',
              citations: ['notes:inode.md#L4'],
            },
            // Card 0 moved to index 1 with exact same front.
            {
              front: 'What does an inode store?',
              back: 'Metadata and pointers.',
              citations: ['notes:inode.md#L3'],
            },
            // Brand new card at index 2.
            {
              front: 'What is a directory entry?',
              back: 'Name-to-inode mapping.',
              citations: ['notes:inode.md#L4'],
            },
          ],
        },
        replaces: initial.id,
      },
      { notebookId: 'default', threadId: null, model: 'sonnet' },
    )
    if (!updated.ok) throw new Error(updated.errors.join('\n'))
    expect(updated.id).toBe(initial.id)
    expect(updated.replaced).toBe(true)

    const artifact = getArtifact(db, initial.id)
    expect(artifact?.revision).toBe(2)
    expect(artifact?.attempts).toHaveLength(1)

    // FSRS state carried over to new indices:
    const s0 = getCardSchedule(db, initial.id, 0, t0)
    const s1 = getCardSchedule(db, initial.id, 1, t0)
    const s2 = getCardSchedule(db, initial.id, 2, t0)
    expect(s0.reps).toBe(r1.schedule.reps)
    expect(s0.dueAt).toBe(r1.schedule.dueAt)
    expect(s1.reps).toBe(r0.schedule.reps)
    expect(s1.dueAt).toBe(r0.schedule.dueAt)
    // Brand new card starts as New (never inherited card 2's old schedule).
    expect(s2.state).toBe('new')
    expect(s2.reps).toBe(0)
  })

  it('rejects invalid replaces targets and bad citations without mutating the existing artifact', async () => {
    const { db, load } = await setup()
    createNotebook(db, { id: 'other', name: 'Other' })
    const initial = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Original',
        scope: { refs: ['notes:inode.md'] },
        payload: { questions: [question()] },
      },
      { notebookId: 'default', threadId: null, model: 'sonnet' },
    )
    if (!initial.ok) throw new Error(initial.errors.join('\n'))
    addAttempt(db, initial.id, [1])

    // Missing id
    const missing = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'X',
        scope: {},
        payload: { questions: [question()] },
        replaces: 'nope',
      },
      { notebookId: 'default', threadId: null, model: null },
    )
    expect(missing.ok).toBe(false)

    // Wrong notebook
    const wrongNotebook = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'X',
        scope: {},
        payload: { questions: [question()] },
        replaces: initial.id,
      },
      { notebookId: 'other', threadId: null, model: null },
    )
    expect(wrongNotebook.ok).toBe(false)

    // Kind mismatch
    const wrongKind = await saveGenerated(
      db,
      load,
      {
        kind: 'flashcards',
        title: 'X',
        scope: {},
        payload: { cards: [{ front: 'f', back: 'b', citations: ['notes:inode.md#L1'] }] },
        replaces: initial.id,
      },
      { notebookId: 'default', threadId: null, model: null },
    )
    expect(wrongKind.ok).toBe(false)

    // Bad citation on valid replaces target leaves original untouched
    const badCite = await saveGenerated(
      db,
      load,
      {
        kind: 'quiz',
        title: 'Broken',
        scope: {},
        payload: { questions: [question({ citations: ['notes:inode.md#L999'] })] },
        replaces: initial.id,
      },
      { notebookId: 'default', threadId: null, model: null },
    )
    expect(badCite.ok).toBe(false)

    const intact = getArtifact(db, initial.id)
    expect(intact?.title).toBe('Original')
    expect(intact?.revision).toBe(1)
    expect(intact?.attempts).toHaveLength(1)
  })
})
