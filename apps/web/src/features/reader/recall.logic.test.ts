import type { BookTermDto, SectionRecallDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  chapterRecallPrompt,
  chapterRecallSentence,
  hasRecall,
  lastRecallSentence,
  recallDraftKey,
  recallPrompt,
  recallStatus,
  recallTerms,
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
    expect(lastRecallSentence(recall({ gaps: '' }))).toBe('Last time you recalled part of it.')
    expect(lastRecallSentence(recall({ outcome: 'shaky', peeked: true, gaps: ' ' }))).toBe(
      'Last time it was hard to recall, looking back at the text.',
    )
  })

  it('names what was missed', () => {
    expect(lastRecallSentence(recall())).toBe(
      'Last time you recalled part of it. Missed: The mask.',
    )
  })
})

describe('chapterRecallPrompt', () => {
  it('asks for a section-by-section check of the whole chapter', () => {
    const prompt = chapterRecallPrompt('Disks spin.\nInodes hold metadata.', false)
    expect(prompt?.split('\n\n')).toEqual([
      'Chapter recall check. I hid the chapter and wrote what I remember from it, without looking back.',
      '> Disks spin.\n> Inodes hold metadata.',
      'Read the attached sections, then check my recall section by section: what I got right, the important ideas I left out (most important first), and anything I got wrong or muddled. Cite the paragraphs.',
    ])
  })

  it('says when they looked back, and lists each section’s earlier gaps', () => {
    const prompt = chapterRecallPrompt('Disks spin.', true, [
      { title: 'Disks', gaps: 'Left out seek time. ' },
      { title: 'Structure', gaps: '' },
      { title: 'Inodes', gaps: 'The mode bits.' },
    ])
    const parts = prompt?.split('\n\n') ?? []
    expect(parts[0]).toContain('but I looked back at it once while writing.')
    expect(parts.at(-1)).toBe(
      'Last time I recalled these sections, I missed:\n- Disks: Left out seek time.\n- Inodes: The mode bits.\nSay whether I have them now.',
    )
  })

  it('returns null for an empty attempt', () => {
    expect(chapterRecallPrompt('  \n ', false)).toBeNull()
  })
})

describe('key terms in recall checks', () => {
  const term = (name: string, file: string): BookTermDto => ({
    id: name,
    term: name,
    definition: `What ${name} is.`,
    chapter: 'ch06',
    file,
    block: 'b1',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    grasp: null,
  })
  const glossary = [
    term('inode', 'ch06/02-inodes.md'),
    term('mask', 'ch06/09-statx.md'),
    term('statx', 'ch06/09-statx.md'),
  ]

  it('picks the terms the recalled sections introduce', () => {
    expect(recallTerms(glossary, ['ch06/09-statx.md'])).toEqual(['mask', 'statx'])
    expect(recallTerms(glossary, ['ch06/02-inodes.md', 'ch06/09-statx.md'])).toEqual([
      'inode',
      'mask',
      'statx',
    ])
    expect(recallTerms(glossary, ['ch07/01.md'])).toEqual([])
    expect(recallTerms(undefined, ['ch06/09-statx.md'])).toEqual([])
  })

  it('names the terms muddled or missed last time first', () => {
    const shaky = {
      ...term('statx', 'ch06/09-statx.md'),
      grasp: {
        last: 'missed' as const,
        tested: 1,
        slipped: 1,
        streak: 0,
        testedAt: '2026-12-14T00:00:00Z',
      },
    }
    expect(
      recallTerms(
        [glossary[0], glossary[1], shaky].flatMap((t) => (t ? [t] : [])),
        ['ch06/02-inodes.md', 'ch06/09-statx.md'],
      ),
    ).toEqual(['statx (missed last time)', 'inode', 'mask'])
  })

  it('asks which terms were used, muddled or left out, before last time’s gaps', () => {
    const parts = recallPrompt('statx is newer.', false, 'The mask.', ['mask', 'statx'])?.split(
      '\n\n',
    )
    expect(parts?.slice(-2)).toEqual([
      'Key terms this section introduces: mask, statx. Say which of them I used correctly, which I muddled, and which I left out.',
      'Last time I recalled it, I missed: The mask. Say whether I have it now.',
    ])
  })

  it('names the chapter’s terms in a chapter recall, at most twelve', () => {
    const many = Array.from({ length: 14 }, (_, i) => `term${i + 1}`)
    const prompt = chapterRecallPrompt('Disks spin.', false, [], many) ?? ''
    expect(prompt.split('\n\n').at(-1)).toBe(
      `Key terms this chapter introduces: ${many.slice(0, 12).join(', ')}, and 2 more. Say which of them I used correctly, which I muddled, and which I left out.`,
    )
  })

  it('adds nothing when the section has no key terms', () => {
    expect(recallPrompt('x', false, null, [])).not.toContain('Key terms')
  })
})

describe('chapterRecallSentence', () => {
  const now = Date.parse('2026-12-14T00:00:00.000Z')

  it('says nothing before the first recall', () => {
    expect(chapterRecallSentence(4, [], now)).toBeNull()
  })

  it('counts recalled and due sections', () => {
    const due = recall()
    const later = recall({ file: 'ch06/02.md', dueAt: '2026-12-20T00:00:00.000Z' })
    expect(chapterRecallSentence(4, [later], now)).toBe("You've recalled 1 of 4 sections before.")
    expect(chapterRecallSentence(4, [due, later], now)).toBe(
      "You've recalled 2 of 4 sections before; 1 is due again.",
    )
    expect(chapterRecallSentence(2, [due, { ...due, file: 'b' }], now)).toBe(
      "You've recalled every section before; 2 are due again.",
    )
  })
})
