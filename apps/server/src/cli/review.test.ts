import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getCardSchedule } from '../artifacts/fsrs.ts'
import { getArtifact, saveArtifact } from '../artifacts/store.ts'
import { runCli } from '../cli.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'

function makeDeck(db: DatabaseSync, title: string, count: number, notebookId = 'default'): string {
  return saveArtifact(db, {
    kind: 'flashcards',
    title,
    scope: { query: 'test' },
    model: 'test-model',
    notebookId,
    threadId: null,
    provenance: [],
    payload: {
      cards: Array.from({ length: count }, (_, i) => ({
        front: `${title} front ${i + 1}`,
        back: `${title} back ${i + 1}`,
        citations: ['src:file.md#L1-2'],
      })),
    },
  })
}

function makeQuiz(db: DatabaseSync, notebookId = 'default'): string {
  return saveArtifact(db, {
    kind: 'quiz',
    title: 'Signals quiz',
    scope: { query: 'test' },
    model: 'test-model',
    notebookId,
    threadId: null,
    provenance: [],
    payload: {
      questions: [
        {
          prompt: 'What interrupts a blocking read?',
          choices: ['A signal', 'A fork', 'A pipe'],
          answer: 0,
          explanation: 'The read returns EINTR.',
          citations: ['src:file.md#L1-2'],
        },
        {
          prompt: 'Which flag closes a descriptor on exec?',
          choices: ['O_APPEND', 'O_CLOEXEC'],
          answer: 1,
          explanation: 'Close-on-exec.',
          citations: ['src:file.md#L1-2'],
        },
        {
          prompt: 'What does SIGKILL allow?',
          choices: ['A handler', 'Nothing'],
          answer: 1,
          explanation: 'It cannot be caught.',
          citations: ['src:file.md#L1-2'],
        },
      ],
    },
  })
}

async function* scripted(lines: string[]): AsyncGenerator<string> {
  for (const line of lines) yield line
}

async function run(db: DatabaseSync, argv: string[], input: string[] = []) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, db, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    input: scripted(input),
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

describe('corvus cards', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = openMemoryDb()
  })

  afterEach(() => {
    db.close()
  })

  it('reviews the notebook queue, records ratings, and brings an Again card back', async () => {
    const deck = makeDeck(db, 'Syscalls', 2)

    const result = await run(db, ['cards'], ['', '1', '', '3', '', '4'])

    expect(result.code).toBe(0)
    expect(result.out).toContain('2 due. Enter shows the answer; q stops.')
    expect(result.out).toContain('Syscalls front 1')
    expect(result.out).toContain('Syscalls back 1')
    expect(result.out).toMatch(/1 Again \(\d+m\)\s+2 Hard/)
    expect(result.out).toContain('Rated 3 cards: 1 Again, 1 Good, 1 Easy.')
    expect(result.out.split('Syscalls front 1').length - 1).toBe(2)
    expect(getCardSchedule(db, deck, 0).reps).toBe(2)
    expect(getCardSchedule(db, deck, 1).reps).toBe(1)
  })

  it('keeps to one deck, re-asks a bad rating, and stops on q', async () => {
    makeDeck(db, 'Signals', 1)
    const pipes = makeDeck(db, 'Pipes', 2)

    const result = await run(db, ['cards', pipes], ['', 'x', '3', 'q'])

    expect(result.code).toBe(0)
    expect(result.out).not.toContain('Signals front')
    expect(result.out).toContain('Type 1, 2, 3 or 4, or q to stop.')
    expect(result.out).toContain('Rated 1 card: 1 Good.')
    expect(getCardSchedule(db, pipes, 1).reps).toBe(0)
  })

  it('says when nothing is due, and lists decks for an unknown one', async () => {
    const empty = await run(db, ['cards'])
    expect(empty.out).toBe('No flashcard decks in this notebook.')

    const deck = makeDeck(db, 'Syscalls', 1)
    await run(db, ['cards', deck], ['', '4'])
    const done = await run(db, ['cards'])
    expect(done.code).toBe(0)
    expect(done.out).toMatch(/^Nothing is due\. The next card is due in \d+d\.$/)

    const unknown = await run(db, ['cards', 'nope'])
    expect(unknown.code).toBe(1)
    expect(unknown.err).toBe('No flashcard deck nope in this notebook. Decks:')
    expect(unknown.out).toBe(`${deck}  Syscalls  (1 cards, 0 due)`)
  })

  it('honours --notebook', async () => {
    createNotebook(db, { id: 'os', name: 'Operating systems' })
    makeDeck(db, 'Default deck', 1)
    makeDeck(db, 'OS deck', 1, 'os')

    const result = await run(db, ['cards', '--notebook', 'os'], ['', '3'])

    expect(result.out).toContain('OS deck front 1')
    expect(result.out).not.toContain('Default deck')
  })
})

describe('corvus quiz', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = openMemoryDb()
  })

  afterEach(() => {
    db.close()
  })

  it('lists quizzes when run without one', async () => {
    expect((await run(db, ['quiz'])).out).toBe('No quizzes in this notebook.')
    const quiz = makeQuiz(db)
    const result = await run(db, ['quiz'])
    expect(result.code).toBe(0)
    expect(result.out).toBe(`${quiz}  Signals quiz  (3 questions)`)
  })

  it('asks every question, reports the score, and saves the attempt', async () => {
    const quiz = makeQuiz(db)

    const result = await run(db, ['quiz', quiz], ['A', 'z', 'a', '?'])

    expect(result.code).toBe(0)
    expect(result.out).toContain('1/3  What interrupts a blocking read?')
    expect(result.out).toContain('  a) A signal')
    expect(result.out).toContain('Right.\nThe read returns EINTR.')
    expect(result.out).toContain("Type a letter from a to b, ? if you don't know, or q to stop.")
    expect(result.out).toContain('Not quite: the answer is b) O_CLOEXEC.')
    expect(result.out).toContain('The answer is b) Nothing.')
    expect(result.out).toContain('Score: 1/3 (33%).')
    const saved = getArtifact(db, quiz)
    expect(saved?.attempts.map((a) => a.answers)).toEqual([[0, 0, null]])

    expect((await run(db, ['quiz'])).out).toBe(`${quiz}  Signals quiz  (3 questions, last 33%)`)
  })

  it('saves nothing when stopped early, and rejects a quiz from another notebook', async () => {
    const quiz = makeQuiz(db)
    const stopped = await run(db, ['quiz', quiz], ['a', 'q'])
    expect(stopped.out).toContain('Stopped after 1 of 3. Nothing was saved.')
    expect(getArtifact(db, quiz)?.attempts).toEqual([])

    createNotebook(db, { id: 'os', name: 'Operating systems' })
    const other = await run(db, ['quiz', quiz, '--notebook', 'os'])
    expect(other.code).toBe(1)
    expect(other.err).toBe(`No quiz ${quiz} in this notebook. Quizzes:`)
    expect(other.out).toBe('No quizzes in this notebook.')
  })
})
