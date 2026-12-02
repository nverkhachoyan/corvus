import type { BookFlagDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import {
  blockPdfPages,
  blockText,
  firstPdfPage,
  flagPages,
  lineDiff,
  openFlagCounts,
  openFlagsByBlock,
  pageFlags,
  reasonSentence,
} from './flags.logic.ts'

const flag = (over: Partial<BookFlagDto>): BookFlagDto => ({
  id: 'f1',
  chapter: 'ch06',
  block: 'b111111',
  file: 'ch06/01-disks.md',
  kind: 'hyphen',
  reason: 'line-end hyphen',
  pdfPage: 4,
  image: 'flags/ch06/page-004.png',
  status: 'open',
  stale: false,
  agentEdit: null,
  ...over,
})

describe('flags logic', () => {
  it('groups open flags of one file by block', () => {
    const flags = [
      flag({}),
      flag({ id: 'f2', kind: 'code' }),
      flag({ id: 'f3', status: 'accepted' }),
      flag({ id: 'f4', file: 'ch06/02-other.md' }),
      flag({ id: 'f5', block: null, file: null }),
    ]
    const map = openFlagsByBlock(flags, 'ch06/01-disks.md')
    expect([...map].map(([b, fs]) => [b, fs.map((f) => f.id)])).toEqual([['b111111', ['f1', 'f2']]])
    expect(pageFlags(flags).map((f) => f.id)).toEqual(['f5'])
    expect([...openFlagCounts(flags)]).toEqual([
      ['ch06/01-disks.md', 2],
      ['ch06/02-other.md', 1],
    ])
  })

  it('finds a block’s Markdown in its file', () => {
    const text =
      '<!-- b:111111 -->\n## Disks\n\n<!-- b:222222 -->\nA plat-\nter.\n\n<a id="x"></a>\n'
    expect(blockText(text, 'b222222')).toBe('A plat-\nter.')
    expect(blockText(text, 'b999999')).toBeNull()
  })

  it('lists pages once, in order, and writes reasons as sentences', () => {
    const pages = flagPages([
      flag({ pdfPage: 9, image: 'a' }),
      flag({ pdfPage: 4 }),
      flag({ pdfPage: 9 }),
    ])
    expect(pages).toEqual([
      { page: 4, image: 'flags/ch06/page-004.png' },
      { page: 9, image: 'a' },
    ])
    expect(reasonSentence('line-end hyphen: “bitmask”')).toBe('Line-end hyphen: “bitmask”')
    expect(reasonSentence('a table')).toBe('A table.')
  })

  it('diffs lines, keeping one line of context around each change', () => {
    expect(lineDiff('a\nb\nc\nd\ne\nf\ng\n', 'a\nB\nc\nd\ne\nf\nG\n')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: '…' },
      { kind: 'same', text: 'f' },
      { kind: 'del', text: 'g' },
      { kind: 'add', text: 'G' },
    ])
    expect(lineDiff('same\n', 'same')).toEqual([])
    expect(lineDiff('x', 'x\ny', 0)).toEqual([{ kind: 'add', text: 'y' }])
  })

  it('reads the PDF page of the blocks under a full-pdf-page marker', () => {
    const text = [
      '<!-- source: book.pdf | chapter-pdf-page: 2 | book-page: 248 -->',
      '<!-- b:aaaaaa -->',
      'Not a PDF page.',
      '<!-- source: book.pdf | chapter-pdf-page: 3 | full-pdf-page: 49 | book-page: 4 -->',
      '<!-- b:bbbbbb -->',
      'On the page.',
      '<!-- b:cccccc -->',
      'Still on it.',
    ].join('\n')
    expect(firstPdfPage(text)).toBe(49)
    expect([...blockPdfPages(text)]).toEqual([
      ['bbbbbbb', 49],
      ['bcccccc', 49],
    ])
    expect(firstPdfPage('<!-- source: x | book-page: 4 -->')).toBeNull()
  })
})
