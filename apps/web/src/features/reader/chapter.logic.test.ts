import type { AnnotationDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  adjacentSections,
  chapterAnnotations,
  chapterBlocks,
  filesBefore,
  lastPages,
  pageAfter,
} from './chapter.logic.ts'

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

describe('chapterBlocks', () => {
  it('finds each block’s file and pages across the sections, skipping ones not loaded', () => {
    const disks = [
      '<!-- source: x.pdf, full-pdf-page: 270, book-page: 248 -->',
      '<!-- b:aaaaaa -->',
      '## Disks',
      '<!-- b:bbbbbb -->',
      'A platter.',
    ].join('\n')
    const structure = [
      '<!-- source: x.pdf, full-pdf-page: 272, book-page: 250 -->',
      '<!-- b:cccccc -->',
      'Block groups.',
    ].join('\n')
    const blocks = chapterBlocks([
      { file: 'ch06/01-disks.md', text: disks },
      { file: 'ch06/02-structure.md', text: structure },
      { file: 'ch06/03-later.md', text: undefined },
    ])
    expect([...blocks.files]).toEqual([
      ['baaaaaa', 'ch06/01-disks.md'],
      ['bbbbbbb', 'ch06/01-disks.md'],
      ['bcccccc', 'ch06/02-structure.md'],
    ])
    expect(blocks.bookPages.get('bbbbbbb')).toBe(248)
    expect(blocks.bookPages.get('bcccccc')).toBe(250)
    expect(blocks.pdfPages.get('bcccccc')).toBe(272)
  })
})

describe('chapter pages across files', () => {
  it('reads the last page markers of a file', () => {
    const text = [
      '<!-- source: x.pdf | full-pdf-page: 252 | book-page: 252 -->',
      '<!-- b:aaaaaa -->',
      'Text.',
      '<!-- source: x.pdf | book-page: 253 -->',
    ].join('\n')
    expect(lastPages(text)).toEqual({ book: 253, pdf: 252 })
    expect(lastPages('<!-- b:aaaaaa -->\nText.')).toEqual({ book: null, pdf: null })
  })

  it('gives a section that opens mid-page the page it opens on, past a file with none', () => {
    const blocks = chapterBlocks([
      {
        file: 'ch06/01-disks.md',
        text: '<!-- b:aaaaaa -->\nA.\n<!-- source: x.pdf | full-pdf-page: 252 | book-page: 252 -->',
      },
      { file: 'ch06/02-short.md', text: '<!-- b:bbbbbb -->\nStill on 252.' },
      { file: 'ch06/03-next.md', text: '<!-- b:cccccc -->\nAnd here.' },
    ])
    expect(blocks.pdfPages.get('baaaaaa')).toBeUndefined()
    expect(blocks.pdfPages.get('bbbbbbb')).toBe(252)
    expect(blocks.pdfPages.get('bcccccc')).toBe(252)
    expect(blocks.bookPages.get('bcccccc')).toBe(252)
  })
})

describe('filesBefore and pageAfter', () => {
  const chapter = {
    id: 'ch06',
    title: 'Chapter 6: Filesystems',
    block: 'b111111',
    pages: null,
    front: 'ch06/00-front.md',
    sections: ['01-a', '02-b', '03-c'].map((name) => ({
      file: `ch06/${name}.md`,
      slug: name.slice(3),
      title: name,
      block: 'b000000',
      pages: null,
      anchors: [],
    })),
  }

  it('lists the opening and the sections above a section', () => {
    expect(filesBefore([chapter], 'ch06/03-c.md')).toEqual([
      'ch06/00-front.md',
      'ch06/01-a.md',
      'ch06/02-b.md',
    ])
    expect(filesBefore([chapter], 'ch06/01-a.md')).toEqual(['ch06/00-front.md'])
    expect(filesBefore([chapter], 'ch07/01-x.md')).toEqual([])
  })

  it('carries the last printed page past files without one', () => {
    expect(pageAfter(['<!-- source: x | book-page: 251 -->', 'No markers.', undefined])).toBe(251)
    expect(pageAfter([])).toBeNull()
  })
})

describe('chapterAnnotations', () => {
  it('keeps the marks on the chapter’s files, by block', () => {
    const marks = [
      mark({ id: 'a1', block: 'b1' }),
      mark({ id: 'a2', block: 'b1' }),
      mark({ id: 'a3', path: 'ch06/02-structure.md', block: 'b2' }),
      mark({ id: 'a4', path: 'ch07/01-other.md', block: 'b3' }),
    ]
    const byBlock = chapterAnnotations(marks, ['ch06/01-disks.md', 'ch06/02-structure.md'])
    expect([...byBlock.keys()]).toEqual(['b1', 'b2'])
    expect(byBlock.get('b1')?.map((m) => m.id)).toEqual(['a1', 'a2'])
  })
})

describe('adjacentSections', () => {
  it('goes from the contents to the first section and back', () => {
    expect(adjacentSections(-1, 3)).toEqual({ prev: null, next: 0 })
    expect(adjacentSections(0, 3)).toEqual({ prev: -1, next: 1 })
    expect(adjacentSections(2, 3)).toEqual({ prev: 1, next: null })
  })
})
