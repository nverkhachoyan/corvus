import type { BookChapterDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import {
  anchorSection,
  anchorTarget,
  bookTarget,
  chapterLabel,
  chapterName,
  figurePath,
  frontParts,
  markedBlocks,
  remarkBook,
  sectionSlug,
} from './book.logic.ts'

type Node = {
  type: string
  value?: string
  children?: Node[]
  data?: { hName?: string; hProperties?: Record<string, unknown> }
}

const html = (value: string): Node => ({ type: 'html', value })
const text = (value: string): Node => ({ type: 'text', value })

/** A section's syntax tree as remark-parse reads it: anchors are paragraphs of inline HTML. */
const SECTION: Node[] = [
  { type: 'paragraph', children: [html('<a id="book-page-248">'), html('</a>')] },
  html('<!-- source: ch06.pdf | chapter-pdf-page: 2 | book-page: 248 -->'),
  { type: 'paragraph', children: [html('<a id="disks">'), html('</a>')] },
  html('<!-- b:aaaaaa -->'),
  { type: 'heading', children: [text('Disks')] },
  html('<!-- b:bbbbbb -->'),
  { type: 'paragraph', children: [text('Files play a role.')] },
  html('<!-- b:cccccc -->'),
  { type: 'list', children: [] },
]

function transform(
  children: Node[],
  skipBlock: string | null = null,
  asideBlocks: ReadonlySet<string> = new Set(),
): Node[] {
  const tree: Node = { type: 'root', children: structuredClone(children) }
  remarkBook({ skipBlock, asideBlocks })(tree)
  return tree.children ?? []
}

describe('remarkBook', () => {
  it('hides markers, tags blocks, and turns page markers and anchors into elements', () => {
    const nodes = transform(SECTION)
    expect(nodes.map((n) => [n.type, n.data?.hName ?? null, n.data?.hProperties ?? null])).toEqual([
      ['paragraph', 'span', { className: ['book-anchor'], dataAnchor: 'book-page-248' }],
      ['paragraph', 'span', { className: ['book-page'], dataPage: '248' }],
      ['paragraph', 'span', { className: ['book-anchor'], dataAnchor: 'disks' }],
      ['heading', null, { dataBlock: 'baaaaaa' }],
      ['paragraph', null, { dataBlock: 'bbbbbbb' }],
      ['list', null, { dataBlock: 'bcccccc' }],
    ])
  })

  it('leaves out the skipped block', () => {
    const nodes = transform(SECTION, 'baaaaaa')
    expect(nodes.some((n) => n.type === 'heading')).toBe(false)
    expect(nodes.filter((n) => n.data?.hProperties?.dataBlock).length).toBe(2)
  })

  it('keeps a section’s first block when it is a paragraph (a chapter with no ## headings)', () => {
    const nodes = transform(SECTION, 'bbbbbbb')
    expect(nodes.filter((n) => n.data?.hProperties?.dataBlock).length).toBe(3)
  })
})

describe('page turns', () => {
  const para = (value: string): Node => ({ type: 'paragraph', children: [text(value)] })
  const turn = (first: string, second: string): Node[] => [
    html('<!-- b:aaaaaa -->'),
    para(first),
    { type: 'paragraph', children: [html('<a id="book-page-254">'), html('</a>')] },
    html('<!-- source: ch06.pdf | book-page: 254 -->'),
    html('<!-- b:bbbbbb -->'),
    para(second),
  ]
  const classes = (nodes: Node[]) =>
    nodes.map((n) => (n.data?.hProperties?.className as string[] | undefined)?.join(' ') ?? '')

  it('joins a paragraph the page splits mid-sentence, keeping both block ids', () => {
    const nodes = transform(turn('its data structures to', 'understand how it works.'))
    expect(classes(nodes)).toEqual([
      'book-runs-on',
      'book-anchor book-turn',
      'book-page book-turn',
      'book-continued',
    ])
    expect(nodes.map((n) => n.data?.hProperties?.dataBlock ?? null)).toEqual([
      'baaaaaa',
      null,
      null,
      'bbbbbbb',
    ])
  })

  it('puts asides on either half after the whole paragraph', () => {
    const nodes = transform(
      turn('its data structures to', 'understand it.'),
      null,
      new Set(['baaaaaa']),
    )
    expect(nodes.map((n) => n.data?.hProperties?.dataAsides ?? classes([n])[0])).toEqual([
      'book-runs-on',
      'book-anchor book-turn',
      'book-page book-turn',
      'book-continued',
      'baaaaaa',
    ])
  })

  it('puts the skipped heading’s asides where it was', () => {
    const nodes = transform(SECTION, 'baaaaaa', new Set(['baaaaaa', 'bbbbbbb']))
    expect(nodes.map((n) => n.data?.hProperties?.dataAsides ?? n.type)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
      'baaaaaa',
      'paragraph',
      'bbbbbbb',
      'list',
    ])
  })

  it('leaves paragraphs that end a sentence apart', () => {
    const nodes = transform(turn('A full sentence.', 'Another one.'))
    expect(classes(nodes)).toEqual(['', 'book-anchor', 'book-page', ''])
  })
})

describe('markedBlocks and frontParts', () => {
  const FRONT = [
    '<!-- b:111111 -->',
    '# Chapter 6: Filesystems',
    '',
    '<!-- b:222222 -->',
    '> Source transcription.',
    '',
    '<!-- b:333333 -->',
    '## Contents',
    '',
    '<!-- b:444444 -->',
    '- [Disks](#disks) — p. 248',
    '',
    '<a id="book-page-247"></a>',
    '<!-- source: ch06.pdf | book-page: 247 -->',
    '',
    '<!-- b:555555 -->',
    'In Chapter 1, we introduced files.',
    '',
    '<!-- b:666666 -->',
    'We begin with disks.',
    '',
  ].join('\n')

  it('reads each block with its id', () => {
    expect(markedBlocks(FRONT).map((b) => b.id)).toEqual([
      'b111111',
      'b222222',
      'b333333',
      'b444444',
      'b555555',
      'b666666',
    ])
    expect(markedBlocks(FRONT)[4]?.text).toBe('In Chapter 1, we introduced files.')
  })

  it('keeps the opening paragraphs and sets the source note apart', () => {
    expect(frontParts(FRONT)).toEqual({
      note: '> Source transcription.',
      intro: 'In Chapter 1, we introduced files.\n\nWe begin with disks.',
    })
  })

  it('joins an opening paragraph the printed page split', () => {
    const split = [
      '<!-- b:555555 -->',
      'We cover the idea of an *environment list*, which is',
      '',
      '<a id="book-page-248"></a>',
      '<!-- source: ch06.pdf | book-page: 248 -->',
      '',
      '<!-- b:666666 -->',
      'a set of variables.',
      '',
      '<!-- b:777777 -->',
      'Next, disks',
      '',
      '<!-- b:888888 -->',
      'stay apart without a page turn.',
    ].join('\n')
    expect(frontParts(split).intro).toBe(
      'We cover the idea of an *environment list*, which is a set of variables.\n\n' +
        'Next, disks\n\nstay apart without a page turn.',
    )
  })
})

describe('bookTarget', () => {
  const ids = new Set(['sysprog-book'])

  it('opens a section at lines or a block, and the front at the contents', () => {
    expect(bookTarget('sysprog-book:ch06/01-disks.md#L5-9', ids)).toEqual({
      bookId: 'sysprog-book',
      chapter: 'ch06',
      section: 'disks',
      at: { lines: { start: 5, end: 9 } },
    })
    expect(bookTarget('sysprog-book:ch06/01-disks.md#b7f3a2c', ids)).toEqual({
      bookId: 'sysprog-book',
      chapter: 'ch06',
      section: 'disks',
      at: { block: 'b7f3a2c' },
    })
    expect(bookTarget('sysprog-book:ch06/00-front.md', ids)).toEqual({
      bookId: 'sysprog-book',
      chapter: 'ch06',
      section: null,
      at: null,
    })
  })

  it('ignores other sources', () => {
    expect(bookTarget('sysprog:ch06/01-disks.md', ids)).toBeNull()
  })
})

describe('paths and labels', () => {
  it('resolves figures inside the book only', () => {
    expect(figurePath('ch06/01-disks.md', '../assets/ch06/figure-6-1.png')).toBe(
      'assets/ch06/figure-6-1.png',
    )
    expect(figurePath('ch06/01-disks.md', '../../etc/x.png')).toBeNull()
    expect(figurePath('ch06/01-disks.md', 'https://x/y.png')).toBeNull()
    expect(figurePath('ch06/01-disks.md', '../book.yaml')).toBeNull()
  })

  it('names sections, chapters and progress', () => {
    expect(sectionSlug('ch06/12-the-stat-system-call.md')).toBe('the-stat-system-call')
    expect(sectionSlug('ch06/00-front.md')).toBeNull()
    expect(chapterLabel('Chapter 6: Overview of Filesystems')).toEqual({
      number: '6',
      title: 'Overview of Filesystems',
    })
    expect(chapterLabel('Preface')).toEqual({ number: null, title: 'Preface' })
    expect(chapterName('06-overview-of-filesystems-and-files')).toBe(
      'Chapter 6 · Overview of Filesystems and Files',
    )
    expect(chapterName('Preface')).toBe('Preface')
    expect(chapterLabel('01-core-concepts')).toEqual({ number: '1', title: 'Core Concepts' })
    expect(chapterLabel('02-fundamentals-of-system-programming')).toEqual({
      number: '2',
      title: 'Fundamentals of System Programming',
    })
    expect(chapterLabel('05-file-i-o-and-login-accounting')).toEqual({
      number: '5',
      title: 'File I/O and Login Accounting',
    })
    expect(chapterLabel('20-appendix-a-creating-libraries')).toEqual({
      number: '20',
      title: 'Appendix A: Creating Libraries',
    })
    expect(chapterLabel('Core Concepts')).toEqual({ number: null, title: 'Core Concepts' })
  })

  it('finds the section holding an anchor', () => {
    const chapter: BookChapterDto = {
      id: 'ch06',
      title: 'Chapter 6',
      block: 'b000000',
      pages: null,
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-a.md',
          slug: 'a',
          title: 'A',
          block: 'b111111',
          pages: null,
          anchors: ['a', 'x'],
        },
        {
          file: 'ch06/02-b.md',
          slug: 'b',
          title: 'B',
          block: 'b222222',
          pages: null,
          anchors: ['b'],
        },
      ],
    }
    expect(anchorSection(chapter, 'b')?.file).toBe('ch06/02-b.md')
    expect(anchorSection(chapter, 'nope')).toBeNull()
  })
})

describe('anchorTarget', () => {
  const chapter = (id: string, anchors: string[], sections: [string, string[]][]) =>
    ({
      id,
      title: id,
      block: 'b000000',
      pages: null,
      front: `${id}/00-front.md`,
      anchors,
      sections: sections.map(([file, a]) => ({
        file,
        slug: file.replace(/^.*\/\d+-|\.md$/g, ''),
        title: file,
        block: 'b000000',
        pages: null,
        anchors: a,
      })),
    }) satisfies BookChapterDto
  const ch06 = chapter('ch06', ['arrays'], [['ch06/01-intro.md', ['intro', 'shared']]])
  const ch11 = chapter('ch11', ['pointers2'], [['ch11/02-equiv.md', ['equiv', 'shared']]])

  it('finds an anchor in the current chapter first', () => {
    expect(anchorTarget([ch06, ch11], ch11, 'shared')).toEqual({
      chapter: 'ch11',
      section: 'equiv',
      file: 'ch11/02-equiv.md',
    })
  })

  it('follows an anchor into another chapter, to a section or its front', () => {
    expect(anchorTarget([ch06, ch11], ch06, 'equiv')?.file).toBe('ch11/02-equiv.md')
    expect(anchorTarget([ch06, ch11], ch06, 'pointers2')).toEqual({
      chapter: 'ch11',
      section: null,
      file: 'ch11/00-front.md',
    })
    expect(anchorTarget([ch06, ch11], ch06, 'nope')).toBeNull()
  })
})
