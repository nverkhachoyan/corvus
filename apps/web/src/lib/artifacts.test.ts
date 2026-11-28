import type { ChatEvent } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { describeScope, formatScore, generatePrompt, savedArtifacts } from './artifacts.ts'
import { formatRoute, parseHash } from './router.ts'

const ID = '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

describe('savedArtifacts', () => {
  it('finds artifacts from successful save_* results only', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'a', name: 'read', input: { ref: 'x:y' } },
      { type: 'tool_result', id: 'a', output: `(id ${ID})`, isError: false },
      { type: 'tool_call', id: 'b', name: 'save_quiz', input: { title: 'Inodes' } },
      { type: 'tool_result', id: 'b', output: 'Not saved: bad refs', isError: true },
      { type: 'tool_call', id: 'c', name: 'mcp__corvus__save_quiz', input: { title: 'Inodes' } },
      { type: 'tool_result', id: 'c', output: `Saved quiz "Inodes" (id ${ID}).`, isError: false },
    ]
    expect(savedArtifacts(events)).toEqual([{ id: ID, kind: 'quiz', title: 'Inodes' }])
  })
})

describe('artifact formatting', () => {
  it('describes scopes, scores and generate prompts', () => {
    expect(describeScope({})).toBe('—')
    expect(describeScope({ query: 'inodes', refs: ['a:b', 'a:c'] })).toBe('inodes · a:b +1')
    expect(formatScore(0.833)).toBe('83%')
    expect(formatScore(null)).toBe('—')
    expect(generatePrompt('quiz', "this week's chapter 6 work. ", 5)).toBe(
      "Make a quiz with 5 questions on this week's chapter 6 work.",
    )
    expect(generatePrompt('flashcards', 'sysprog:a.c#L1-9')).toBe(
      'Make a flashcard deck on sysprog:a.c#L1-9.',
    )
  })
})

describe('review routes', () => {
  it('round-trips review routes; the old library route opens a new chat', () => {
    expect(parseHash('#/library')).toEqual({ view: 'chat', threadId: null })
    expect(parseHash(`#/review/${ID}`)).toEqual({ view: 'review', artifactId: ID })
    expect(formatRoute({ view: 'review', artifactId: ID })).toBe(`#/review/${ID}`)
    expect(parseHash('#/review/')).toEqual({ view: 'chat', threadId: null })
  })
})
