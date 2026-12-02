import { describe, expect, it } from 'vitest'
import { emptyChat } from './empty.logic.ts'

const plain = { hasMarks: false, inReader: false }

describe('emptyChat', () => {
  it('keeps the repository prompts for a notebook of the learner’s own work', () => {
    const chat = emptyChat([{ kind: 'git' }, { kind: 'file' }], plain)
    expect(chat.heading).toBe('Ask about your repo, notes, or latest work.')
    expect(chat.prompts).toContain('Review my latest code')
  })

  it('talks only about the book in a book notebook, and the tags once there are some', () => {
    const chat = emptyChat([{ kind: 'book' }, { kind: 'file' }], plain)
    expect(chat.heading).toBe('Ask about your book, your tagged passages, or ask for an explorer.')
    expect(chat.prompts.join(' ')).not.toMatch(/code|repo|week/i)
    expect(chat.prompts).toContain('Where did I leave off?')
    expect(emptyChat([{ kind: 'book' }], { ...plain, hasMarks: true }).prompts).toContain(
      'Review my tagged passages',
    )
  })

  it('asks about documents when there are only uploads', () => {
    expect(emptyChat([{ kind: 'file' }], plain).heading).toBe('Ask about your documents.')
  })

  it('blends the book and the repository', () => {
    const chat = emptyChat([{ kind: 'git' }, { kind: 'book' }], plain)
    expect(chat.prompts).toEqual([
      'Where am I?',
      'What did I do this week?',
      "Quiz me on what I've read so far",
      'Review my latest code',
    ])
  })

  it('asks about the open section beside the Reader', () => {
    const chat = emptyChat([{ kind: 'git' }], { hasMarks: true, inReader: true })
    expect(chat.heading).toBe('Ask about what you’re reading.')
    expect(chat.prompts).toContain('Go over the passages I tagged')
  })
})
