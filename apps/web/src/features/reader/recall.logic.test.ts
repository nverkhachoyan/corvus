import type { SectionRecallDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  hasRecall,
  lastRecallSentence,
  recallDraftKey,
  recallPrompt,
  recallStatus,
} from './recall.logic.ts'

function recall(patch: Partial<SectionRecallDto> = {}): SectionRecallDto {
  return {
    chapter: 'ch06',
    file: 'ch06/09-statx.md',
    outcome: 'partial',
    peeked: false,
    gaps: 'The mask.',
    recalledAt: '2026-12-10T10:00:00.000Z',
    attempts: 1,
    dueAt: '2026-12-13T10:00:00.000Z',
    ...patch,
  }
}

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

  it('asks whether last time’s gaps are fixed', () => {
    const prompt = recallPrompt('A mask picks the fields.', false, ' The mask bits. ') ?? ''
    expect(prompt.split('\n\n').at(-1)).toBe(
      'Last time I recalled it, I missed: The mask bits. Say whether I have it now.',
    )
    expect(recallPrompt('x', false, '  ')).not.toContain('Last time')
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

describe('recallStatus', () => {
  const at = (iso: string) => Date.parse(iso)

  it('says when a recall is due', () => {
    expect(recallStatus(recall(), at('2026-12-13T10:00:00.000Z'))).toEqual({
      label: 'Recall due',
      due: true,
    })
  })

  it('names the last verdict and how many days until it comes back', () => {
    expect(recallStatus(recall(), at('2026-12-10T12:00:00.000Z'))).toEqual({
      label: 'Recalled in part · again in 3 days',
      due: false,
    })
    expect(recallStatus(recall({ outcome: 'solid' }), at('2026-12-13T01:00:00.000Z')).label).toBe(
      'Recalled well · again in a day',
    )
    expect(recallStatus(recall({ outcome: 'shaky' }), at('2026-12-11T00:00:00.000Z')).label).toBe(
      'Recall was shaky · again in 3 days',
    )
  })
})

describe('lastRecallSentence', () => {
  it('describes the previous attempt, and whether they looked back', () => {
    expect(lastRecallSentence(recall())).toBe('Last time you recalled part of it.')
    expect(lastRecallSentence(recall({ outcome: 'shaky', peeked: true }))).toBe(
      'Last time it was hard to recall, looking back at the text.',
    )
  })
})
