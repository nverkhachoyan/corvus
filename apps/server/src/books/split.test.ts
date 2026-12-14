import { describe, expect, it } from 'vitest'
import { CHAPTER, NOVEL } from './books.fixtures.ts'
import {
  alignBlocks,
  assignBlockIds,
  markBlocks,
  scanBlocks,
  slugify,
  splitChapter,
  splitLines,
  stripMarkers,
} from './split.ts'

describe('scanBlocks', () => {
  it('reads headings, paragraphs, loose lists and fenced code as top-level blocks', () => {
    const blocks = scanBlocks(splitLines(CHAPTER))
    const kinds = blocks.map((b) => `${b.kind}:${b.text.split('\n')[0]}`)
    expect(kinds).toEqual([
      'heading:# Chapter 6: Filesystems',
      'quote:> Source transcription. Printed pages 247–250.',
      'heading:## Contents',
      'list:- [Disks](#disks) — p. 248',
      'other:In Chapter 1, we introduced files.',
      'heading:## Disks',
      'other:Files play a role.',
      'heading:### Disk Geometry',
      'other:A platter is a disk.',
      'other:![Figure 6-1: A surface](../assets/ch06/figure-6-1.png)',
      'list:- one',
      'code:```c',
      'other:Files play a role.',
      'other:Still disks, on the next page.',
      'heading:## Structure',
      'other:See [Disks](#disks).',
      'other:| a | b |',
    ])
    const code = blocks.find((b) => b.kind === 'code')
    expect(code?.text).toBe('```c\nint x;\n\nint y;\n```\n')
  })
})

describe('assignBlockIds', () => {
  it('gives repeated text different ids and is stable for the same chapter', () => {
    const blocks = scanBlocks(splitLines(CHAPTER))
    const ids = assignBlockIds('ch06', blocks).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => /^b[0-9a-f]{6}$/.test(id))).toBe(true)
    expect(assignBlockIds('ch06', blocks).map((b) => b.id)).toEqual(ids)
    expect(assignBlockIds('ch07', blocks).map((b) => b.id)).not.toEqual(ids)
  })

  it('lengthens every id while two collide', () => {
    const many = Array.from({ length: 5000 }, (_, i) => `Paragraph ${i}.\n\n`).join('')
    const ids = assignBlockIds('ch01', scanBlocks(splitLines(many))).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]?.length).toBeGreaterThan(7)
  })

  it('hashes text with whitespace normalized', () => {
    const [a] = assignBlockIds('ch01', scanBlocks(splitLines('Some  text\nhere.\n')))
    const [b] = assignBlockIds('ch01', scanBlocks(splitLines('Some text here.\n')))
    expect(a?.hash).toBe(b?.hash)
  })
})

describe('splitChapter', () => {
  const split = splitChapter('ch06', CHAPTER)

  it('keeps the title, contents and opening paragraphs as the front matter', () => {
    expect(split.title).toBe('Chapter 6: Filesystems')
    expect(split.pages).toBe('247–250')
    expect(split.front.text).toContain('In Chapter 1, we introduced files.')
    expect(split.front.text).not.toContain('book-page-248')
    expect(split.block?.id).toBe(split.front.blocks[0]?.id)
  })

  it('starts each section at the anchors and page marker above its heading', () => {
    expect(split.sections.map((s) => [s.slug, s.pages, s.heading?.title])).toEqual([
      ['disks', '248–249', 'Disks'],
      ['structure', '249–250', 'Structure'],
    ])
    expect(split.sections[0]?.text.startsWith('<a id="book-page-248"></a>\n')).toBe(true)
    expect(split.sections[0]?.anchors).toEqual([
      'book-page-248',
      'disks',
      'disk-geometry',
      'book-page-249',
    ])
  })

  it('falls back to a slug of the heading when no anchor names it', () => {
    const s = splitChapter('ch01', '# T\n\n## The stat() Call\n\nText.\n')
    expect(s.sections[0]?.slug).toBe('the-stat-call')
    expect(slugify('The Kernel’s Filesystem Interface')).toBe('the-kernel-s-filesystem-interface')
  })

  it('folds accents in slugs', () => {
    expect(slugify('Café')).toBe('cafe')
    expect(slugify('Résumé naïf')).toBe('resume-naif')
    expect(slugify('Señales')).toBe('senales')
  })

  it('keeps every section slug unique, non-empty and clear of the front matter', () => {
    const s = splitChapter(
      'ch01',
      '# T\n\n## Quicksort\n\nA.\n\n## Heaps\n\nB.\n\n## Quicksort\n\nC.\n\n## 日本語\n\nD.\n\n## Введение\n\nE.\n\n## Front\n\nF.\n',
    )
    expect(s.sections.map((p) => p.slug)).toEqual([
      'quicksort',
      'heaps',
      'quicksort-2',
      'section',
      'section-2',
      'front-2',
    ])
  })

  it('makes a chapter with no ## headings one section named after the chapter', () => {
    const novel = [
      '# Chapter I',
      '',
      '> Extracted from `kafka.pdf`. Printed pages 4–5.',
      '',
      '## Contents',
      '',
      '',
      '<a id="book-page-4"></a>',
      '<!-- source: kafka.pdf | chapter-pdf-page: 1 | full-pdf-page: 4 | book-page: 4 -->',
      '',
      'One morning, Gregor woke.',
      '',
      '<a id="book-page-5"></a>',
      '<!-- source: kafka.pdf | chapter-pdf-page: 2 | full-pdf-page: 5 | book-page: 5 -->',
      '',
      'He lay on his back.',
      '',
    ].join('\n')
    const s = splitChapter('ch01', novel)
    expect(s.front.text).toContain('## Contents')
    expect(s.front.text).not.toContain('book-page-4')
    expect(s.sections.map((x) => [x.slug, x.pages, x.heading])).toEqual([
      ['chapter-i', '4–5', null],
    ])
    expect(s.sections[0]?.text.startsWith('<a id="book-page-4"></a>\n')).toBe(true)
    expect(s.sections[0]?.blocks.map((b) => b.text.trim())).toEqual([
      'One morning, Gregor woke.',
      'He lay on his back.',
    ])
    expect(s.front.text + (s.sections[0]?.text ?? '')).toBe(novel)
  })
})

describe('markBlocks and stripMarkers', () => {
  it('puts a marker directly above each block and round-trips to the original', () => {
    const split = splitChapter('ch06', CHAPTER)
    const lines = splitLines(CHAPTER)
    const parts = [split.front, ...split.sections]
    const marked = parts.map((p) => markBlocks(lines, p))
    expect(marked[1]).toContain(`<!-- b:${split.sections[0]?.heading?.id.slice(1)} -->\n## Disks\n`)
    expect(marked[1]).toContain('int x;\n\nint y;')
    expect(marked.map(stripMarkers).join('')).toBe(CHAPTER)
  })

  it('round-trips text without a final newline', () => {
    const text = '# T\n\n## A\n\nLast line'
    const split = splitChapter('ch01', text)
    const lines = splitLines(text)
    const joined = [split.front, ...split.sections].map((p) => stripMarkers(markBlocks(lines, p)))
    expect(joined.join('')).toBe(text)
  })
})

describe('alignBlocks', () => {
  it('keeps unchanged blocks and a block changed alone between two of them', () => {
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([0, 1, 2])
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual([0, null, 1, 2])
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'c'])).toEqual([0, 2])
    expect(alignBlocks(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'd'])).toEqual([0, null, null, 3])
    expect(alignBlocks(['h', 'b'], ['H', 'b'])).toEqual([0, 1])
    expect(alignBlocks([], ['a'])).toEqual([null])
  })
})

describe('custom section splits for chapters without ## headings', () => {
  it('splits a headingless chapter between paragraphs, stores plain labels, and round-trips byte for byte', () => {
    const base = splitChapter('ch01', NOVEL)
    const body = base.sections[0]?.blocks ?? []
    expect(body).toHaveLength(5)
    const splits = [
      { block: body[0]?.id ?? '', title: 'Gregor wakes up' },
      { block: body[2]?.id ?? '', title: 'Knock at the door' },
      { block: body[4]?.id ?? '', title: 'The chief clerk' },
    ]
    const s = splitChapter('ch01', NOVEL, splits)
    expect(s.sections.map((p) => [p.slug, p.title, p.pages, p.generated])).toEqual([
      ['gregor-wakes-up', 'Gregor wakes up', '4', true],
      ['knock-at-the-door', 'Knock at the door', '5', true],
      ['the-chief-clerk', 'The chief clerk', '6', true],
    ])
    expect(s.sections[1]?.text.startsWith('<a id="book-page-5"></a>\n')).toBe(true)
    expect(s.sections[2]?.text.startsWith('<a id="book-page-6"></a>\n')).toBe(true)
    const lines = splitLines(NOVEL)
    const joined = [s.front, ...s.sections].map((p) => stripMarkers(markBlocks(lines, p))).join('')
    expect(joined).toBe(NOVEL)
  })

  it('prepends the chapter title when the first split starts after the opening paragraph and deduplicates slugs', () => {
    const base = splitChapter('ch01', NOVEL)
    const body = base.sections[0]?.blocks ?? []
    const s = splitChapter('ch01', NOVEL, [
      { block: body[2]?.id ?? '', title: 'Scene' },
      { block: body[4]?.id ?? '', title: 'Scene' },
    ])
    expect(s.sections.map((p) => [p.slug, p.title])).toEqual([
      ['chapter-i', 'Chapter I'],
      ['scene', 'Scene'],
      ['scene-2', 'Scene'],
    ])
  })

  it('rejects splits on chapters that already have ## headings or invalid block order', () => {
    const base = splitChapter('ch06', CHAPTER)
    const first = base.sections[0]?.blocks[0]?.id ?? ''
    expect(() => splitChapter('ch06', CHAPTER, [{ block: first, title: 'Custom' }])).toThrow(
      /already has ## headings/,
    )
    const novelBlocks = splitChapter('ch01', NOVEL).sections[0]?.blocks ?? []
    expect(() =>
      splitChapter('ch01', NOVEL, [
        { block: novelBlocks[3]?.id ?? '', title: 'Second' },
        { block: novelBlocks[1]?.id ?? '', title: 'First' },
      ]),
    ).toThrow(/ascending order/)
    expect(() => splitChapter('ch01', NOVEL, [{ block: 'b000000', title: 'Missing' }])).toThrow(
      /not a body block/,
    )
  })
})
