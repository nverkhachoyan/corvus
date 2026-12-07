import type { ChatProvider, Detection, TurnInput } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import { createThread, getMessages } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { getArtifact, saveArtifact } from '../generators/artifacts.ts'
import { createNotebook } from '../notebooks.ts'
import { openMemoryDb } from '../store/index.ts'
import { reviewHeader } from './review.ts'

function setup() {
  const db = openMemoryDb()
  const quizId = saveArtifact(db, {
    kind: 'quiz',
    title: 'Disks',
    scope: {},
    model: null,
    notebookId: 'default',
    threadId: null,
    provenance: [],
    payload: {
      questions: [
        {
          prompt: 'What moves the head?',
          choices: ['The spindle', 'The actuator arm', 'The platter'],
          answer: 1,
          explanation: 'The actuator arm swings the heads across the platter.',
          citations: ['bk:ch06/01-disks.md#b111111'],
        },
      ],
    },
  })
  const deckId = saveArtifact(db, {
    kind: 'flashcards',
    title: 'Disk terms',
    scope: {},
    model: null,
    notebookId: 'default',
    threadId: null,
    provenance: [],
    payload: {
      cards: [
        {
          front: 'Seek time',
          back: 'Moving the head to a track',
          citations: ['bk:ch06/01-disks.md'],
        },
      ],
    },
  })
  const quiz = getArtifact(db, quizId)
  const deck = getArtifact(db, deckId)
  if (!quiz || !deck) throw new Error('artifacts not saved')
  return { db, quiz, deck }
}

describe('reviewHeader', () => {
  it('names a checked wrong answer, the right one and the explanation', () => {
    const { quiz } = setup()
    expect(reviewHeader(quiz, { artifactId: quiz.id, item: 0, answer: 2, revealed: true })).toBe(
      [
        '[Currently in Review, beside this chat]',
        `Quiz: Disks (${quiz.id}, 1 question)`,
        'Question 1 of 1: What moves the head?',
        'Choices:',
        '- The spindle',
        '- The actuator arm',
        '- The platter',
        "The learner's answer: The platter (incorrect)",
        'Correct answer: The actuator arm',
        'Explanation shown: The actuator arm swings the heads across the platter.',
        'Cites: bk:ch06/01-disks.md#b111111',
      ].join('\n'),
    )
  })

  it('keeps the answer out until the question is checked', () => {
    const { quiz } = setup()
    const header = reviewHeader(quiz, { artifactId: quiz.id, item: 0, answer: 0, revealed: false })
    expect(header).toContain('The learner picked "The spindle" but hasn\'t checked it yet.')
    expect(header).not.toContain('Correct answer')
    expect(header).not.toContain('swings')
  })

  it('says when no question is open', () => {
    const { quiz } = setup()
    expect(reviewHeader(quiz, { artifactId: quiz.id })).toContain('no question open')
  })

  it("shows a card's back only once it was turned", () => {
    const { deck } = setup()
    const front = reviewHeader(deck, { artifactId: deck.id, item: 0, revealed: false })
    expect(front).toContain('Card 1 of 1, front: Seek time')
    expect(front).not.toContain('Moving the head')
    expect(reviewHeader(deck, { artifactId: deck.id, item: 0, revealed: true })).toContain(
      'Back (turned): Moving the head to a track',
    )
  })
})

describe('a turn from the companion beside Review', () => {
  it('puts the question on screen ahead of the message, and stores only what was typed', async () => {
    const { db, quiz } = setup()
    const calls: TurnInput[] = []
    const provider: ChatProvider = {
      id: 'fake',
      label: 'Fake',
      async detect(): Promise<Detection> {
        return { available: true, detail: 'fake' }
      },
      async listModels() {
        return [{ id: 'default', label: 'Default' }]
      },
      async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
        calls.push(input)
        yield { type: 'text', text: 'The spindle only turns the platters.' }
        yield { type: 'done', status: 'completed' }
      },
    }
    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, thread.id, 'Why is my answer wrong?', {
      review: { artifactId: quiz.id, item: 0, answer: 0, revealed: true },
    })
    expect(calls[0]?.prompt).toContain('Question 1 of 1: What moves the head?')
    expect(calls[0]?.prompt).toContain("The learner's answer: The spindle (incorrect)")
    expect(calls[0]?.prompt?.endsWith('\n\nWhy is my answer wrong?')).toBe(true)
    expect(getMessages(db, thread.id)[0]?.content).toBe('Why is my answer wrong?')

    // A quiz from another notebook adds nothing.
    createNotebook(db, { name: 'Elsewhere', id: 'elsewhere' })
    const other = createThread(db, { notebookId: 'elsewhere' })
    await runChatTurn(db, provider, other.id, 'Why?', { review: { artifactId: quiz.id, item: 0 } })
    expect(calls[1]?.prompt).toBe('Why?')
  })
})
