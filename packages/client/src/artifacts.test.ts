import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import {
  describeScope,
  formatScore,
  generateRequest,
  savedArtifacts,
  savedPodcasts,
} from './artifacts.ts'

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

  it('links a reworked deck once, titled from the result', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'a', name: 'mcp__corvus__rework_flashcard', input: { card: 3 } },
      {
        type: 'tool_result',
        id: 'a',
        output: `Reworked card 3 of "Ch. 6 cards" (id ${ID}). It keeps its schedule.`,
        isError: false,
      },
      { type: 'tool_call', id: 'b', name: 'rework_flashcard', input: { card: 5 } },
      {
        type: 'tool_result',
        id: 'b',
        output: `Reworked card 5 of "Ch. 6 cards" (id ${ID}).`,
        isError: false,
      },
    ]
    expect(savedArtifacts(events)).toEqual([{ id: ID, kind: 'flashcards', title: 'Ch. 6 cards' }])
  })

  it('links the book deck that add_flashcards started or added to', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'a', name: 'mcp__corvus__add_flashcards', input: { book: 'bk' } },
      {
        type: 'tool_result',
        id: 'a',
        output: `Started the deck "OSTEP: my cards" (id ${ID}) with 1 card. They are new.`,
        isError: false,
      },
      { type: 'tool_call', id: 'b', name: 'add_flashcards', input: { book: 'bk' } },
      {
        type: 'tool_result',
        id: 'b',
        output: `Added 2 cards to "OSTEP: my cards" (id ${ID}), now 3 cards.`,
        isError: false,
      },
    ]
    expect(savedArtifacts(events)).toEqual([
      { id: ID, kind: 'flashcards', title: 'OSTEP: my cards' },
    ])
  })
})

describe('savedPodcasts', () => {
  it('finds podcasts from successful create_podcast results only', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call', id: 'a', name: 'read', input: { ref: 'x:y' } },
      { type: 'tool_result', id: 'a', output: `(id ${ID})`, isError: false },
      { type: 'tool_call', id: 'b', name: 'create_podcast', input: { title: 'Failed' } },
      { type: 'tool_result', id: 'b', output: 'Error', isError: true },
      {
        type: 'tool_call',
        id: 'c',
        name: 'mcp__corvus__create_podcast',
        input: { title: 'Ch. 6' },
      },
      { type: 'tool_result', id: 'c', output: `Queued podcast (id ${ID}).`, isError: false },
      { type: 'tool_call', id: 'd', name: 'create_podcast', input: {} },
      { type: 'tool_result', id: 'd', output: `Queued (id ${ID}).`, isError: false },
    ]
    expect(savedPodcasts(events)).toEqual([
      { id: ID, title: 'Ch. 6' },
      { id: ID, title: null },
    ])
  })
})

describe('artifact formatting', () => {
  it('describes scopes and formats scores', () => {
    expect(describeScope({})).toBe('—')
    expect(describeScope({ query: 'inodes', refs: ['a:b', 'a:c'] })).toBe('inodes · a:b +1')
    expect(formatScore(0.833, 6)).toBe('5/6')
    expect(formatScore(1, 8)).toBe('8/8')
    expect(formatScore(null, 8)).toBe('—')
  })
})

describe('generateRequest', () => {
  it('turns the dialog choices into one chat message', () => {
    const base = {
      kind: 'quiz',
      topic: '',
      size: 'standard',
      difficulty: 'medium',
      sourceId: null,
    } as const
    expect(generateRequest(base)).toBe("Make a quiz on this week's work.")
    expect(generateRequest({ ...base, topic: "this week's chapter 6 work. ", size: 'fewer' })).toBe(
      "Make a quiz with 4 questions on this week's chapter 6 work.",
    )
    expect(generateRequest({ ...base, kind: 'flashcards', topic: 'sysprog:a.c#L1-9' })).toBe(
      'Make a flashcard deck on sysprog:a.c#L1-9.',
    )
    expect(
      generateRequest({
        ...base,
        size: 'more',
        difficulty: 'hard',
        topic: 'inodes\nindirect blocks',
      }),
    ).toBe(
      'Make a quiz with 12 questions on inodes; indirect blocks. Make it hard: reasoning, edge cases and reading code, not recall.',
    )
    expect(
      generateRequest({
        ...base,
        kind: 'flashcards',
        size: 'fewer',
        difficulty: 'easy',
        sourceId: 'notes',
      }),
    ).toBe(
      "Make a flashcard deck with 6 cards on this week's work. Keep it easy: key facts, definitions and what things are for. Use only the notes source.",
    )
    expect(
      generateRequest({
        ...base,
        topic: 'notes:inode.md',
        replaces: { id: ID, title: 'Inodes' },
      }),
    ).toBe(
      `Regenerate the existing quiz "Inodes" (id ${ID}) from the current sources on notes:inode.md. Save it with replaces="${ID}" so past attempts and history are preserved.`,
    )
    expect(
      generateRequest({
        ...base,
        kind: 'flashcards',
        size: 'fewer',
        topic: 'notes:inode.md',
        replaces: { id: ID, title: 'Inode cards' },
      }),
    ).toBe(
      `Regenerate the existing flashcard deck "Inode cards" (id ${ID}) with 6 cards from the current sources on notes:inode.md. Save it with replaces="${ID}" so past attempts and spaced-repetition scheduling are preserved.`,
    )
  })
})
