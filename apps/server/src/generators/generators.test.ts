import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { QuizQuestion } from '@corvus/shared'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createNotebook } from '../notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/index.ts'
import { writeStudyLog } from '../study-log.ts'
import {
  addAttempt,
  checkCitations,
  deleteArtifact,
  getArtifact,
  listArtifacts,
  saveGenerated,
  setArtifactModel,
} from './index.ts'
import { quizQuestionSchema } from './schemas.ts'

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
    expect(listArtifacts(db, 'default')[0]).toMatchObject({ attemptCount: 1, lastScore: 0.5 })
  })
})
