import { describe, expect, it } from 'vitest'
import {
  anchorLine,
  currentHeading,
  pagesLabel,
  sectionHeadings,
  topBlockId,
} from './reader.logic.ts'

describe('pagesLabel', () => {
  it('says p. for one page and pp. for more', () => {
    expect(pagesLabel('253')).toBe('p. 253')
    expect(pagesLabel('253–257')).toBe('pp. 253–257')
    expect(pagesLabel('254, 258')).toBe('pp. 254, 258')
  })
})

describe('sectionHeadings', () => {
  it('lists ## and ### headings as readers see them, skipping code', () => {
    const md = [
      '# Title',
      '## One real `ext4` partition',
      'Text',
      '```sh',
      '## not a heading',
      '```',
      '### Parts [you](x.md) will **meet**',
      '#### too deep',
    ].join('\n')
    expect(sectionHeadings(md)).toEqual([
      { level: 2, text: 'One real ext4 partition', slug: 'one-real-ext4-partition' },
      { level: 3, text: 'Parts you will meet', slug: 'parts-you-will-meet' },
    ])
  })
})

describe('topBlockId', () => {
  it('finds the first block still showing below the top', () => {
    const blocks = [
      { id: 'ba', bottom: 90 },
      { id: 'bb', bottom: 140 },
      { id: 'bc', bottom: 300 },
    ]
    expect(topBlockId(blocks, 100)).toBe('bb')
    expect(topBlockId(blocks, 0)).toBe('ba')
    expect(topBlockId(blocks, 400)).toBeNull()
  })
})

describe('anchorLine', () => {
  it('lands on the last block starting at or before the cited line', () => {
    expect(anchorLine([1, 5, 9, 14], 10)).toBe(9)
    expect(anchorLine([1, 5, 9, 14], 5)).toBe(5)
    expect(anchorLine([4, 9], 2)).toBe(4)
    expect(anchorLine([], 2)).toBeNull()
  })
})

describe('currentHeading', () => {
  it('is the last heading at or above the reading line', () => {
    expect(currentHeading([120, 900, 1800], 80)).toBe(-1)
    expect(currentHeading([120, 900, 1800], 120)).toBe(0)
    expect(currentHeading([-600, 40, 700], 80)).toBe(1)
    expect(currentHeading([-1800, -900, -10], 80)).toBe(2)
    expect(currentHeading([], 80)).toBe(-1)
  })
})
