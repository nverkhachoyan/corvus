import type { BookChapterDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import { movedBlockRef, movedBlockRoute } from './movedBlock.logic.ts'

const CHAPTER: BookChapterDto = {
  id: 'ch06',
  title: 'Filesystems',
  block: 'b111111',
  pages: null,
  front: 'ch06/00-front.md',
  sections: [
    {
      file: 'ch06/01-disks.md',
      slug: 'disks',
      title: 'Disks',
      block: 'b2',
      pages: null,
      anchors: [],
    },
  ],
}

const at = { block: 'bbbbbbb' }

describe('movedBlockRef', () => {
  it('asks from the front when the cited section is gone', () => {
    expect(movedBlockRef('bk', CHAPTER, 'old', at, undefined)).toBe('bk:ch06/00-front.md#bbbbbbb')
  })

  it('waits for the section text, then asks only when the block is missing', () => {
    expect(movedBlockRef('bk', CHAPTER, 'disks', at, undefined)).toBeNull()
    expect(movedBlockRef('bk', CHAPTER, 'disks', at, '<!-- b:bbbbbb -->\nText\n')).toBeNull()
    expect(movedBlockRef('bk', CHAPTER, 'disks', at, '<!-- b:cccccc -->\nText\n')).toBe(
      'bk:ch06/01-disks.md#bbbbbbb',
    )
  })

  it('asks nothing for line cites or no target', () => {
    expect(
      movedBlockRef('bk', CHAPTER, 'old', { lines: { start: 1, end: 2 } }, undefined),
    ).toBeNull()
    expect(movedBlockRef('bk', CHAPTER, 'old', null, undefined)).toBeNull()
  })
})

describe('movedBlockRoute', () => {
  it('opens the section the server found the block in', () => {
    expect(movedBlockRoute('bk', 'bk:ch06/01-old.md#bb1', 'ch06/03-new.md', 'bb1')).toEqual({
      view: 'book',
      bookId: 'bk',
      chapter: 'ch06',
      section: 'new',
      at: { block: 'bb1' },
    })
  })

  it('stays when the block is where it was asked about, and opens a front on its contents', () => {
    expect(movedBlockRoute('bk', 'bk:ch06/01-a.md#bb1', 'ch06/01-a.md', 'bb1')).toBeNull()
    expect(movedBlockRoute('bk', 'bk:ch06/01-a.md#bb1', 'ch07/00-front.md', 'bb1')).toMatchObject({
      chapter: 'ch07',
      section: null,
      at: null,
    })
  })
})
