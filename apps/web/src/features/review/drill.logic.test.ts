import type { DueFlashcardDto, Flashcard, QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  deckDrillPrompt,
  drillQuestionCount,
  dueDrillPrompt,
  quizDrillPrompt,
  reworkPrompt,
} from './drill.logic.ts'

const question = (prompt: string, citations: string[] = []): QuizQuestion => ({
  prompt,
  choices: ['fork', 'exec', 'wait'],
  answer: 1,
  explanation: 'exec replaces the image.',
  citations,
})

const card = (front: string, back: string, citations: string[] = []): Flashcard => ({
  front,
  back,
  citations,
})

describe('drillQuestionCount', () => {
  it('asks for two questions per miss, between 3 and 10', () => {
    expect(drillQuestionCount(1)).toBe(3)
    expect(drillQuestionCount(3)).toBe(6)
    expect(drillQuestionCount(9)).toBe(10)
  })
})

describe('quizDrillPrompt', () => {
  it('lists each missed question with the wrong pick, the answer and its citations', () => {
    const questions = [
      question('Which call replaces the process image?', ['sysprog:ch24.md#b1a2']),
      question('Which call waits?'),
      question('Which call duplicates the process?'),
    ]
    const text = quizDrillPrompt('Process API', questions, [0, 2], [0, 2, null])
    expect(text).toContain('Quiz me on the questions I just missed in "Process API"')
    expect(text).toContain('make a new quiz of 4 questions')
    expect(text).toContain('new angle instead of repeating the question')
    expect(text).toContain(
      '1. Which call replaces the process image? I picked "fork"; the answer is "exec" (cites `sysprog:ch24.md#b1a2`).',
    )
    expect(text).toContain(
      `2. Which call duplicates the process? I didn't know; the answer is "exec".`,
    )
    expect(text).not.toContain('Which call waits?')
  })

  it('says which misses the learner was sure of and adds lucky guesses after the misses', () => {
    const questions = [
      question('Which call replaces the process image?'),
      question('Which call waits?'),
      question('Which call duplicates the process?'),
    ]
    const text = quizDrillPrompt(
      'Process API',
      questions,
      [0],
      [2, 1, 1],
      ['sure', 'guess', 'guess'],
      [1, 2],
    )
    expect(text).toContain('questions I just missed or only guessed right in "Process API"')
    expect(text).toContain('make a new quiz of 6 questions')
    expect(text).toContain('Where I was sure of a wrong pick, find the belief behind it first.')
    expect(text).toContain(
      '1. Which call replaces the process image? I picked "wait" and was sure of it; the answer is "exec".',
    )
    expect(text).toContain('2. Which call waits? I guessed "exec" and got it right by luck.')
    expect(text).toContain('3. Which call duplicates the process? I guessed "exec"')
  })

  it('passes on what the learner wrote before the choices and asks to start from it', () => {
    const questions = [
      question('Which call replaces the process image?'),
      question('Which call waits?'),
      question('Which call duplicates the process?'),
    ]
    const text = quizDrillPrompt(
      'Process API',
      questions,
      [0, 2],
      [0, 0, null],
      [],
      [],
      ['  it copies\n the process ', null, 'no idea really'],
    )
    expect(text).toContain(
      '1. Which call replaces the process image? I first wrote "it copies the process", then picked "fork"; the answer is "exec".',
    )
    expect(text).toContain(
      `2. Which call duplicates the process? I first wrote "no idea really", then said I didn't know; the answer is "exec".`,
    )
    expect(text).toContain('Where I wrote an answer first, start from what I wrote')
    expect(quizDrillPrompt('Process API', questions, [0], [0, 1, 1])).not.toContain('Where I wrote')
  })

  it('returns null when nothing was missed', () => {
    expect(quizDrillPrompt('Quiz', [question('Q?')], [], [1])).toBeNull()
    expect(quizDrillPrompt('Quiz', [question('Q?')], [5], [1])).toBeNull()
  })

  it('flattens long multi-line prompts and caps the list', () => {
    const long = `Given\n\n\`\`\`c\n${'x = x + 1;\n'.repeat(40)}\`\`\`\nwhat prints?`
    const questions = Array.from({ length: 14 }, () => question(long))
    const missed = questions.map((_, i) => i)
    const text =
      quizDrillPrompt(
        'Loops',
        questions,
        missed,
        missed.map(() => 0),
      ) ?? ''
    const lines = text.split('\n')
    expect(lines.filter((l) => /^\d+\. /.test(l))).toHaveLength(12)
    expect(text).toContain('…and 2 more (see my review history).')
    expect(lines[2]?.length).toBeLessThan(320)
    expect(lines[2]).toContain('…')
  })
})

describe('deckDrillPrompt', () => {
  it('lists the cards marked Again with their answers and asks for understanding, not recall', () => {
    const cards = [
      card('What is a zombie process?', 'A child that exited but was not waited for.', [
        'sysprog:ch26.md#b77',
      ]),
      card('What does SIGCHLD signal?', 'A child changed state.'),
    ]
    const text = deckDrillPrompt('Processes deck', cards, [0])
    expect(text).toContain('Quiz me on the flashcards I just missed in "Processes deck"')
    expect(text).toContain('make a new quiz of 3 questions')
    expect(text).toContain("not whether I can repeat the card's answer back")
    expect(text).toContain(
      '1. What is a zombie process? → A child that exited but was not waited for. (cites `sysprog:ch26.md#b77`)',
    )
    expect(text).not.toContain('SIGCHLD')
  })

  it('returns null with no missed cards', () => {
    expect(deckDrillPrompt('Deck', [card('a', 'b')], [])).toBeNull()
  })
})

const due = (
  deckTitle: string,
  cardIndex: number,
  lapses: number,
  citations: string[] = [],
): DueFlashcardDto => ({
  artifactId: deckTitle,
  deckTitle,
  cardIndex,
  card: card(`Front ${cardIndex}`, `Back ${cardIndex}`, citations),
  schedule: {
    artifactId: deckTitle,
    cardIndex,
    state: 'relearning',
    dueAt: '2026-12-14T12:00:00.000Z',
    stability: 1,
    difficulty: 5,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 4,
    lapses,
    lastReviewAt: '2026-12-14T11:00:00.000Z',
    isDue: false,
  },
  previews: {
    again: { dueAt: '2026-12-14T12:01:00.000Z', intervalMs: 60_000 },
    hard: { dueAt: '2026-12-14T12:05:00.000Z', intervalMs: 300_000 },
    good: { dueAt: '2026-12-14T12:10:00.000Z', intervalMs: 600_000 },
    easy: { dueAt: '2026-12-15T12:00:00.000Z', intervalMs: 86_400_000 },
  },
})

describe('dueDrillPrompt', () => {
  it('names one deck in the request and how often each card was forgotten', () => {
    const text = dueDrillPrompt([
      due('Syscalls', 2, 4, ['sysprog:io.md#b7']),
      due('Syscalls', 5, 0),
    ])
    expect(text).toContain('Quiz me on the flashcards I just missed in "Syscalls"')
    expect(text).toContain('make a new quiz of 4 questions')
    expect(text).toContain('Spend more questions on the cards I have forgotten most often.')
    expect(text).toContain(
      '1. Front 2 → Back 2 [forgotten 4 times before] (cites `sysprog:io.md#b7`)',
    )
    expect(text?.endsWith('2. Front 5 → Back 5')).toBe(true)
  })

  it("names each card's deck when the cards come from several decks", () => {
    const text = dueDrillPrompt([due('Syscalls', 0, 1), due('Memory', 3, 0)])
    expect(text).toContain('in my daily review across 2 decks:')
    expect(text).toContain('1. Front 0 → Back 0 ["Syscalls", forgotten once before]')
    expect(text).toContain('2. Front 3 → Back 3 ["Memory"]')
  })

  it('returns null when nothing slipped', () => {
    expect(dueDrillPrompt([])).toBeNull()
  })
})

describe('reworkPrompt', () => {
  it('names the deck, card number, the card and how often it was forgotten', () => {
    const prompt = reworkPrompt(due('Ch. 6', 2, 4, ['bk:ch06/01.md#b7f3a2c']))
    expect(prompt.split('\n')).toEqual([
      'Rework this flashcard. I keep forgetting it (forgotten 4 times).',
      '',
      'Deck "Ch. 6" (id `Ch. 6`), card 3',
      'Front: Front 2',
      'Back: Back 2',
      'Cites: `bk:ch06/01.md#b7f3a2c`',
      '',
      'Help me work out why it does not stick and propose a better card. Save it once I agree.',
    ])
  })

  it('flattens long sides and leaves out an empty citation line', () => {
    const item = { ...due('D', 0, 1), card: card(`a\n\n${'x'.repeat(700)}`, 'b') }
    const prompt = reworkPrompt(item)
    expect(prompt).toContain('(forgotten once)')
    expect(prompt).not.toContain('Cites:')
    const front = prompt.split('\n').find((l) => l.startsWith('Front: ')) ?? ''
    expect(front.length).toBe('Front: '.length + 600)
    expect(front.endsWith('…')).toBe(true)
  })
})
