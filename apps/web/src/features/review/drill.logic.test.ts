import type { Flashcard, QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import { deckDrillPrompt, drillQuestionCount, quizDrillPrompt } from './drill.logic.ts'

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
