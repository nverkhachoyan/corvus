import type { SectionWarmupDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import { offerWarmup, WARMUP_PROMPT, warmupReviewPrompt } from './warmup.logic.ts'

const WARMUP: SectionWarmupDto = {
  chapter: 'ch06',
  file: 'ch06/01-disks.md',
  questions: ['Why two surfaces?', 'What does seek time measure?'],
  createdAt: '2026-12-14T10:00:00.000Z',
}

describe('warm-up prompts', () => {
  it('asks for questions without answers and opens with the message the agent looks for', () => {
    expect(WARMUP_PROMPT.startsWith('Warm-up questions. ')).toBe(true)
    expect(WARMUP_PROMPT).toContain('without answers or hints')
  })

  it('lists the questions to check after reading', () => {
    const prompt = warmupReviewPrompt(WARMUP.questions)
    expect(prompt.startsWith('Warm-up review. ')).toBe(true)
    expect(prompt).toContain('my guess from this chat')
    expect(prompt.endsWith('1. Why two surfaces?\n2. What does seek time measure?')).toBe(true)
  })
})

describe('offerWarmup', () => {
  it('offers a warm-up only on a first look at a section without one', () => {
    expect(offerWarmup(false, undefined)).toBe(true)
    expect(offerWarmup(true, undefined)).toBe(false)
    expect(offerWarmup(null, undefined)).toBe(false)
    expect(offerWarmup(false, WARMUP)).toBe(false)
  })
})
