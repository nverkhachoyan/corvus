import { describe, expect, it } from 'vitest'
import { answerTitle, pinPlaces } from './pin.logic.ts'

describe('pinPlaces', () => {
  const books = new Set(['bk'])

  it('keeps refs into book chapters, once each, with a short label', () => {
    expect(
      pinPlaces(
        [
          'bk:ch06/01-disks.md#b5d20aa',
          'notes:week1.md#L1-4',
          'bk:ch06/02-structure.md#L20-28',
          'bk:ch06/01-disks.md#b5d20aa',
          'bk:book.yaml',
        ],
        books,
      ),
    ).toEqual([
      { bookId: 'bk', ref: 'bk:ch06/01-disks.md#b5d20aa', label: '01-disks.md ¶ b5d20aa' },
      { bookId: 'bk', ref: 'bk:ch06/02-structure.md#L20-28', label: '02-structure.md:20-28' },
    ])
  })

  it('finds nothing when no book is cited', () => {
    expect(pinPlaces(['notes:a.md#L1-2'], books)).toEqual([])
  })
})

describe('answerTitle', () => {
  it('takes the opening sentence as plain text', () => {
    expect(answerTitle('A **block** is one or more sectors. It is the unit of I/O.')).toBe(
      'A block is one or more sectors.',
    )
  })

  it('shortens a long opening at a word', () => {
    const title = answerTitle(`${'word '.repeat(30)}end`)
    expect(title.length).toBeLessThanOrEqual(80)
    expect(title.endsWith('word…')).toBe(true)
  })
})
