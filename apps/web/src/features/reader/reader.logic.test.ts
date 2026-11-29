import { describe, expect, it } from 'vitest'
import {
  anchorLine,
  EMPTY_PROGRESS,
  guideTarget,
  pagesLabel,
  parseProgress,
  sectionHeadings,
  withScroll,
  withVisit,
} from './reader.logic.ts'

describe('guideTarget', () => {
  const guides = new Set(['ch06-guide'])

  it('sends a guide section ref to the Reader at its lines, and a guide root to its contents', () => {
    expect(guideTarget('ch06-guide:04-groups.md#L12-20', guides)).toEqual({
      guideId: 'ch06-guide',
      file: '04-groups.md',
      lines: { start: 12, end: 20 },
    })
    expect(guideTarget('ch06-guide:04-groups.md', guides)).toMatchObject({ lines: null })
    expect(guideTarget('ch06-guide:', guides)).toEqual({
      guideId: 'ch06-guide',
      file: null,
      lines: null,
    })
  })

  it('leaves refs to other sources, and nonsense, alone', () => {
    expect(guideTarget('sysprog:chapters/06.md#L1-5', guides)).toBeNull()
    expect(guideTarget('not a ref', guides)).toBeNull()
  })
})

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

describe('reading progress', () => {
  it('parses what was stored, ignoring anything malformed', () => {
    expect(parseProgress(null)).toEqual(EMPTY_PROGRESS)
    expect(parseProgress('{oops')).toEqual(EMPTY_PROGRESS)
    expect(
      parseProgress(
        JSON.stringify({ lastFile: 'a.md', opened: ['a.md', 3], scroll: { 'a.md': 120, b: -4 } }),
      ),
    ).toEqual({ lastFile: 'a.md', opened: ['a.md'], scroll: { 'a.md': 120 } })
  })

  it('records visits once each and scroll offsets per section', () => {
    let p = withVisit(EMPTY_PROGRESS, 'a.md')
    p = withVisit(p, 'b.md')
    p = withVisit(p, 'a.md')
    expect(p).toMatchObject({ lastFile: 'a.md', opened: ['a.md', 'b.md'] })
    expect(withScroll(p, 'b.md', 310.6).scroll).toEqual({ 'b.md': 311 })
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
