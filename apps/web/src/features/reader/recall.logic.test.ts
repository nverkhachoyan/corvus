import { describe, expect, it } from 'vitest'
import { hasRecall, recallDraftKey, recallPrompt } from './recall.logic.ts'

describe('recallPrompt', () => {
  it('quotes the learner’s words line by line and asks for an idea-by-idea check', () => {
    const prompt = recallPrompt(
      '  statx returns more fields than stat.\n\nIt takes a mask.  \n',
      false,
    )
    expect(prompt).toBe(
      [
        'Recall check. I hid the text and wrote what I remember from this section, without looking back.',
        '> statx returns more fields than stat.\n>\n> It takes a mask.',
        'Read the section, then check my recall against it: what I got right, the important ideas I left out (most important first), and anything I got wrong or muddled. Cite the paragraphs.',
      ].join('\n\n'),
    )
  })

  it('says when the learner looked back at the text', () => {
    expect(recallPrompt('A mask picks the fields.', true)).toContain(
      'but I looked back at it once while writing.',
    )
  })

  it('keeps the quote in one block so the section chip stays separate', () => {
    const prompt = recallPrompt('one\n\n\ntwo', false) ?? ''
    expect(prompt.split('\n\n')[1]).toBe('> one\n>\n>\n> two')
  })

  it('returns null for an empty attempt', () => {
    expect(recallPrompt('  \n ', false)).toBeNull()
    expect(hasRecall(' \n')).toBe(false)
    expect(hasRecall('x')).toBe(true)
  })
})

describe('recallDraftKey', () => {
  it('keys drafts by section ref', () => {
    expect(recallDraftKey('book:ch06/09-statx.md')).toBe('corvus:recall:book:ch06/09-statx.md')
  })
})
