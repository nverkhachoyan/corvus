import { describe, expect, it } from 'vitest'
import { comparePrompt, hasTyped } from './typedAnswer.logic.ts'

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
