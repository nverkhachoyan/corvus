import type { SectionWarmupDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  CHAPTER_WARMUP_PROMPT,
  chapterWarmupReviewPrompt,
  offerChapterWarmup,
  offerWarmup,
  WARMUP_PROMPT,
  warmupReviewPrompt,
} from './warmup.logic.ts'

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

  it('asks for a chapter warm-up with the message the agent looks for', () => {
    expect(CHAPTER_WARMUP_PROMPT.startsWith('Chapter warm-up questions. ')).toBe(true)
    expect(CHAPTER_WARMUP_PROMPT).toContain('without answers or hints')
  })

  it('checks a chapter warm-up section by section, numbering across sections', () => {
    const prompt = chapterWarmupReviewPrompt([
      { title: 'Disks', questions: ['Why two surfaces?'] },
      { title: 'Caches', questions: ['Why does locality help?', 'What gets evicted?'] },
    ])
    expect(prompt.startsWith("Warm-up review. I've read the chapter now.")).toBe(true)
    expect(prompt).toContain(
      'Disks\n1. Why two surfaces?\n\nCaches\n2. Why does locality help?\n3. What gets evicted?',
    )
  })

  it('checks a single warmed-up section like the section page does', () => {
    expect(chapterWarmupReviewPrompt([{ title: 'Disks', questions: WARMUP.questions }])).toBe(
      warmupReviewPrompt(WARMUP.questions),
    )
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

describe('offerChapterWarmup', () => {
  it('offers a chapter warm-up only on a first look at a chapter without warm-ups', () => {
    expect(offerChapterWarmup(false, 0)).toBe(true)
    expect(offerChapterWarmup(true, 0)).toBe(false)
    expect(offerChapterWarmup(null, 0)).toBe(false)
    expect(offerChapterWarmup(false, 1)).toBe(false)
  })
})
