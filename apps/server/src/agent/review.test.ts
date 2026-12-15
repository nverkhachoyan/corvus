import { createFakeProvider } from '@corvus/provider-testing/fake'
import { describe, expect, it } from 'vitest'
import { getArtifact, saveArtifact } from '../artifacts/store.ts'
import { createThread, getMessages } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'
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

  it('says how sure the learner was and flags a confident miss or a lucky guess', () => {
    const { quiz } = setup()
    const wrong = reviewHeader(quiz, {
      artifactId: quiz.id,
      item: 0,
      answer: 2,
      revealed: true,
      confidence: 'sure',
    })
    expect(wrong).toContain("The learner's answer: The platter (incorrect, marked sure)")
    expect(wrong).toContain('A confident miss')
    const lucky = reviewHeader(quiz, {
      artifactId: quiz.id,
      item: 0,
      answer: 1,
      revealed: true,
      confidence: 'guess',
    })
    expect(lucky).toContain("The learner's answer: The actuator arm (correct, marked a guess)")
    expect(lucky).toContain('A lucky guess')
    const unsure = reviewHeader(quiz, {
      artifactId: quiz.id,
      item: 0,
      answer: 1,
      revealed: true,
      confidence: 'unsure',
    })
    expect(unsure).toContain('(correct, marked unsure)')
    expect(unsure).not.toContain('A lucky guess')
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

  it('leaves the choices out while the learner answers a quiz question from memory', () => {
    const { quiz } = setup()
    const quizId = quiz.id
    const hidden = reviewHeader(quiz, {
      artifactId: quizId,
      item: 0,
      answer: null,
      revealed: false,
      choicesHidden: true,
      typed: ' the motor ',
    })
    expect(hidden).toContain('Their answer so far: the motor')
    expect(hidden).toContain('The choices are hidden.')
    expect(hidden).not.toContain('The actuator arm')
    expect(hidden).toContain('Cites: bk:ch06/01-disks.md#b111111')

    const checked = reviewHeader(quiz, {
      artifactId: quizId,
      item: 0,
      answer: 1,
      revealed: true,
      typed: 'the motor',
    })
    expect(checked).toContain('- The actuator arm')
    expect(checked).toContain('Before seeing the choices, the learner wrote: the motor')
    expect(checked).toContain("The learner's answer: The actuator arm (correct)")
  })

  it("passes on the learner's typed answer, clipped, before and after turning", () => {
    const { deck } = setup()
    const before = reviewHeader(deck, {
      artifactId: deck.id,
      item: 0,
      revealed: false,
      typed: '  moving the arm  ',
    })
    expect(before).toContain("The learner's answer so far (typed, not checked yet): moving the arm")
    expect(before).not.toContain('Moving the head')
    const after = reviewHeader(deck, {
      artifactId: deck.id,
      item: 0,
      revealed: true,
      typed: 'x'.repeat(2500),
    })
    expect(after).toContain(
      `The learner typed this answer before turning it: ${'x'.repeat(2000)}… (cut)`,
    )
    expect(after).not.toContain('x'.repeat(2001))
    expect(
      reviewHeader(deck, { artifactId: deck.id, item: 0, revealed: true, typed: ' ' }),
    ).not.toContain('typed')
  })
})

describe('a turn from the companion beside Review', () => {
  it('puts the question on screen ahead of the message, and stores only what was typed', async () => {
    const { db, quiz } = setup()
    const provider = createFakeProvider({
      turn: () => [
        { type: 'text', text: 'The spindle only turns the platters.' },
        { type: 'done', status: 'completed' },
      ],
    })
    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, thread.id, 'Why is my answer wrong?', {
      review: { artifactId: quiz.id, item: 0, answer: 0, revealed: true },
    })
    expect(provider.calls[0]?.prompt).toContain('Question 1 of 1: What moves the head?')
    expect(provider.calls[0]?.prompt).toContain("The learner's answer: The spindle (incorrect)")
    expect(provider.calls[0]?.prompt?.endsWith('\n\nWhy is my answer wrong?')).toBe(true)
    expect(getMessages(db, thread.id)[0]?.content).toBe('Why is my answer wrong?')

    createNotebook(db, { name: 'Elsewhere', id: 'elsewhere' })
    const other = createThread(db, { notebookId: 'elsewhere' })
    await runChatTurn(db, provider, other.id, 'Why?', { review: { artifactId: quiz.id, item: 0 } })
    expect(provider.calls[1]?.prompt).toBe('Why?')
  })
})
