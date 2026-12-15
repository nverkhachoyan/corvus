import type { AnnotationDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  annotationsByBlock,
  blockBookPages,
  cardPrompt,
  cleanQuote,
  editedAnnotation,
  explorePrompt,
  type NoteDraft,
  noteDraftChanged,
  noteDraftKey,
  parseNoteDrafts,
  passageContext,
  quoteSpan,
  saveStep,
  sectionNoteDrafts,
  typedTag,
} from './annotate.logic.ts'

const mark = (over: Partial<AnnotationDto>): AnnotationDto => ({
  id: 'a1',
  sourceId: 'sp',
  path: 'ch06/01-disks.md',
  block: 'b111111',
  quote: null,
  tags: ['key'],
  note: '',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  stale: false,
  ...over,
})

describe('blockBookPages', () => {
  it('gives each block the printed page before it', () => {
    const text = [
      '<!-- b:aaaaaa -->',
      'Before any page.',
      '<!-- source: x.pdf, full-pdf-page: 270, book-page: 248 -->',
      '<!-- b:bbbbbb -->',
      'On 248.',
      '<!-- source: x.pdf, full-pdf-page: 271, book-page: 249 -->',
      '<!-- b:cccccc -->',
      'On 249.',
    ].join('\n')
    expect([...blockBookPages(text)]).toEqual([
      ['bbbbbbb', 248],
      ['bcccccc', 249],
    ])
  })
})

describe('passageContext', () => {
  it('labels the passage by section, page and block', () => {
    expect(passageContext('sp:a.md#b1', 'Disks', 248, 'b1', '  seek\n time ')).toEqual({
      ref: 'sp:a.md#b1',
      label: 'Disks · p. 248 · ¶ b1',
      quote: 'seek time',
    })
  })

  it('leaves the page out when the block has none', () => {
    expect(passageContext('r', 'Disks', undefined, 'b1', null).label).toBe('Disks · ¶ b1')
  })
})

describe('cleanQuote', () => {
  it('is null for blank words', () => {
    expect(cleanQuote('  \n ')).toBeNull()
    expect(cleanQuote(undefined)).toBeNull()
  })
})

describe('cardPrompt', () => {
  it('asks for a card on the passage or on the selected words', () => {
    expect(cardPrompt(null)).toBe('Make a flashcard from this passage.')
    expect(cardPrompt('inode')).toBe('Make a flashcard from the selected words in this passage.')
  })
})

describe('explorePrompt', () => {
  it('names the selection when there is one', () => {
    expect(explorePrompt('x')).toMatch(/selected words/)
    expect(explorePrompt(null)).toBe('Build an interactive explorer for this passage.')
  })
})

describe('editedAnnotation', () => {
  const marks = [mark({ id: 'a1' }), mark({ id: 'a2', quote: 'seek time' })]

  it('opens the mark it was opened from', () => {
    expect(editedAnnotation(marks, { block: 'x', quote: null, id: 'a2' })?.id).toBe('a2')
  })

  it('finds the block’s mark on the same words', () => {
    expect(editedAnnotation(marks, { block: 'b111111', quote: null, id: null })?.id).toBe('a1')
    expect(editedAnnotation(marks, { block: 'b111111', quote: 'seek time', id: null })?.id).toBe(
      'a2',
    )
    expect(editedAnnotation(marks, { block: 'b111111', quote: 'other', id: null })).toBeNull()
  })
})

describe('typedTag', () => {
  it('stores a typed tag the way the server does', () => {
    expect(typedTag('  #Exam Prep ')).toBe('exam-prep')
  })
})

describe('saveStep', () => {
  it('creates, updates, deletes or does nothing', () => {
    expect(saveStep(null, ['key'], '')).toEqual({ kind: 'create' })
    expect(saveStep(null, [], ' ')).toEqual({ kind: 'none' })
    expect(saveStep(mark({}), [], 'a note')).toEqual({ kind: 'update', id: 'a1' })
    expect(saveStep(mark({}), [], '')).toEqual({ kind: 'delete', id: 'a1' })
  })
})

describe('annotationsByBlock', () => {
  it('keeps this section’s marks, by block', () => {
    const map = annotationsByBlock(
      [mark({ id: 'a1' }), mark({ id: 'a2' }), mark({ id: 'a3', path: 'other.md' })],
      'ch06/01-disks.md',
    )
    expect(map.get('b111111')?.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(map.size).toBe(1)
  })
})

describe('quoteSpan', () => {
  it('finds words across text pieces, matching whitespace loosely', () => {
    expect(quoteSpan(['The seek\n', 'time is long.'], 'seek time')).toEqual({
      start: { piece: 0, offset: 4 },
      end: { piece: 1, offset: 4 },
    })
  })

  it('is null when the words aren’t there', () => {
    expect(quoteSpan(['The seek time'], 'rotation')).toBeNull()
    expect(quoteSpan(['x'], '  ')).toBeNull()
  })
})

const draft = (over: Partial<NoteDraft> = {}): NoteDraft => ({
  bookId: 'sp',
  file: 'ch06/01-disks.md',
  block: 'b111111',
  quote: null,
  id: null,
  tags: ['key'],
  typed: '',
  note: 'Half a thought',
  ...over,
})

describe('noteDraftKey', () => {
  it('names a saved mark by its id and a new one by its paragraph and words', () => {
    expect(noteDraftKey('sp', { block: 'b111111', quote: null }, mark({ id: 'a9' }))).toBe(
      'mark:a9',
    )
    expect(noteDraftKey('sp', { block: 'b111111', quote: 'seek time' }, null)).toBe(
      'new:sp|b111111|seek time',
    )
    expect(noteDraftKey('sp', { block: 'b111111', quote: null }, null)).toBe('new:sp|b111111|')
  })
})

describe('noteDraftChanged', () => {
  it('is false for an untouched new editor and for one matching the saved mark', () => {
    expect(noteDraftChanged(null, { tags: [], typed: '', note: '' })).toBe(false)
    const saved = mark({ tags: ['key', 'revisit'], note: 'Seek **time**' })
    expect(
      noteDraftChanged(saved, { tags: ['revisit', 'key'], typed: ' ', note: 'Seek **time**' }),
    ).toBe(false)
  })

  it('is true for a typed note, a picked tag, a half-typed tag or an edited note', () => {
    expect(noteDraftChanged(null, { tags: [], typed: '', note: 'x' })).toBe(true)
    expect(noteDraftChanged(null, { tags: ['key'], typed: '', note: '' })).toBe(true)
    expect(noteDraftChanged(null, { tags: [], typed: 'disk', note: '' })).toBe(true)
    const saved = mark({ tags: ['key'], note: 'old' })
    expect(noteDraftChanged(saved, { tags: ['key'], typed: '', note: 'new' })).toBe(true)
    expect(noteDraftChanged(saved, { tags: [], typed: '', note: 'old' })).toBe(true)
    expect(noteDraftChanged(saved, { tags: ['key', 'question'], typed: '', note: 'old' })).toBe(
      true,
    )
  })
})

describe('sectionNoteDrafts', () => {
  it("keeps this file's drafts by paragraph and leaves out the one being edited", () => {
    const drafts = {
      'new:sp|b111111|': draft(),
      'mark:a2': draft({ block: 'b222222', id: 'a2' }),
      'new:sp|b333333|': draft({ block: 'b333333', file: 'ch06/02-structure.md' }),
      'new:other|b111111|': draft({ bookId: 'other' }),
    }
    const shown = sectionNoteDrafts(drafts, 'sp', 'ch06/01-disks.md', 'mark:a2')
    expect([...shown.keys()]).toEqual(['b111111'])
    expect(sectionNoteDrafts(drafts, 'sp', 'ch06/01-disks.md', null).size).toBe(2)
  })
})

describe('parseNoteDrafts', () => {
  it('reads drafts back and drops damaged ones', () => {
    const good = draft({ quote: 'seek time', id: 'a1' })
    expect(
      parseNoteDrafts({
        a: good,
        b: { ...good, tags: ['key', 3] },
        c: { ...good, quote: 4 },
        d: 'nope',
        e: { ...good, note: undefined },
      }),
    ).toEqual({ a: good })
    expect(parseNoteDrafts(null)).toEqual({})
    expect(parseNoteDrafts([good])).toEqual({})
  })
})
