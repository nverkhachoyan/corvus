import { describe, expect, it } from 'vitest'
import { chapterProblems, type IngestChapter, sameChapters } from './ingest.ts'

const FIRST: IngestChapter = { number: '01', title: 'One', first: 2, last: 4 }
const SECOND: IngestChapter = { number: '02', title: 'Two', first: 5, last: 9 }
const TWO: IngestChapter[] = [FIRST, SECOND]

describe('chapterProblems', () => {
  it('accepts valid chapters with gaps and rejects bad numbers, ranges, and overlaps', () => {
    expect(chapterProblems(TWO, 10)).toEqual([])
    expect(chapterProblems([], 10)).toEqual(['Add at least one chapter'])
    expect(
      chapterProblems(
        [
          { number: '1', title: '', first: 1, last: 2 },
          { number: '02', title: '', first: 0, last: 3 },
          { number: '03', title: '', first: 6, last: 5 },
          { number: '03', title: '', first: 7, last: 11 },
          { number: '05', title: '', first: 9, last: 10 },
        ],
        10,
      ),
    ).toEqual([
      'A chapter number is two digits, like 01',
      'Chapter 02: pages run from 1 to 10',
      'Chapter 03 ends before it starts',
      'Chapter 03 is listed twice',
      'Chapter 03: pages run from 1 to 10',
      'Chapters 02 and 1 share page 1',
      'Chapters 03 and 05 share page 9',
    ])
  })

  it('rejects non-integer page bounds and overly long titles', () => {
    expect(
      chapterProblems([{ number: '01', title: 'x'.repeat(201), first: 1.5, last: 3 }], 10),
    ).toEqual(['Chapter 01 needs a first and a last page', 'Chapter 01: the title is too long'])
  })
})

describe('sameChapters', () => {
  it('compares chapter lists by exact fields and order', () => {
    expect(sameChapters(TWO, [...TWO])).toBe(true)
    expect(sameChapters(TWO, TWO.slice(0, 1))).toBe(false)
    expect(sameChapters(TWO, [SECOND, FIRST])).toBe(false)
    expect(sameChapters(TWO, [{ ...FIRST, title: 'Changed' }, SECOND])).toBe(false)
    expect(sameChapters(null, TWO)).toBe(false)
    expect(sameChapters(null, null)).toBe(false)
  })
})
