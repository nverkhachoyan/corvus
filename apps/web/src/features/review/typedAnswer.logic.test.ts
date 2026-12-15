import { describe, expect, it } from 'vitest'
import { comparePrompt, hasTyped, quizComparePrompt } from './typedAnswer.logic.ts'

const card = { front: 'Seek time', back: 'Time to move the head to a track', citations: [] }

describe('comparePrompt', () => {
  it('lists the front, the typed answer and the back, with the ratings of the screen', () => {
    const prompt = comparePrompt({
      deckTitle: 'Disk terms',
      deckId: 'a1',
      cardIndex: 2,
      card,
      typed: '  how long the arm takes\nto get there ',
      ratings: 'spaced',
    })
    expect(prompt).toContain('Deck "Disk terms" (id `a1`), card 3')
    expect(prompt).toContain('Front: Seek time')
    expect(prompt).toContain('My answer: how long the arm takes\n  to get there')
    expect(prompt).toContain('Back: Time to move')
    expect(prompt).toContain('(Again, Hard, Good or Easy)')
  })

  it('names the pass ratings and clips a long answer', () => {
    const prompt = comparePrompt({
      deckTitle: 'Disk terms',
      deckId: 'a1',
      cardIndex: 0,
      card,
      typed: 'y'.repeat(3000),
      ratings: 'pass',
    })
    expect(prompt).toContain('(Again or Got it (I knew it))')
    expect(prompt).toContain(`${'y'.repeat(1499)}…`)
    expect(prompt).not.toContain('y'.repeat(1500))
  })
})

describe('hasTyped', () => {
  it('ignores whitespace', () => {
    expect(hasTyped(' \n ')).toBe(false)
    expect(hasTyped(' a ')).toBe(true)
  })
})

describe('quizComparePrompt', () => {
  const question = {
    prompt: 'What does fsync flush?',
    choices: ['Stdio buffer', 'Page cache to disk'],
    answer: 1,
    explanation: 'Kernel buffers.',
    citations: [],
  }

  it('asks to judge the written answer on its own, with the pick and the right answer', () => {
    const prompt = quizComparePrompt({
      quizTitle: 'Systems',
      quizId: 'q1',
      questionIndex: 0,
      question,
      typed: ' dirty pages\nto the disk ',
      picked: 0,
    })
    expect(prompt).toContain('Quiz "Systems" (id `q1`), question 1')
    expect(prompt).toContain('Question: What does fsync flush?')
    expect(prompt).toContain('My answer: dirty pages\n  to the disk')
    expect(prompt).toContain('Then I picked: Stdio buffer')
    expect(prompt).toContain('Correct answer: Page cache to disk')
    expect(prompt).toContain('Judge my written answer on its own, not my pick')
  })

  it("says so when the learner didn't know", () => {
    const prompt = quizComparePrompt({
      quizTitle: 'Systems',
      quizId: 'q1',
      questionIndex: 0,
      question,
      typed: 'no idea, maybe the cache',
      picked: null,
    })
    expect(prompt).toContain("Then I picked: nothing (I said I didn't know)")
  })
})
