import type { PickUpRowDto } from '@corvus/shared/notebooks'
import { withTimeZone } from '@corvus/testing/time'
import { describe, expect, it } from 'vitest'
import { homeMeta, homePrompts, overviewSegments, rowRoute } from './notebookHome.logic.ts'

describe('notebook home logic', () => {
  it('describes the notebook in one line', () => {
    const created = '2026-11-20T12:00:00.000Z'
    withTimeZone('UTC', () => {
      expect(homeMeta(3, created)).toBe('3 sources · Created Nov 20, 2026')
      expect(homeMeta(1, created)).toBe('1 source · Created Nov 20, 2026')
      expect(homeMeta(0, created)).toBe('Created Nov 20, 2026')
    })
    expect(withTimeZone('Pacific/Kiritimati', () => homeMeta(0, created))).toBe(
      'Created Nov 21, 2026',
    )
    expect(homeMeta(2, 'not a date')).toBe('2 sources')
  })

  it('splits bold key terms out of the overview', () => {
    expect(overviewSegments('You study **inodes** and **statx()**.')).toEqual([
      { text: 'You study ', bold: false },
      { text: 'inodes', bold: true },
      { text: ' and ', bold: false },
      { text: 'statx()', bold: true },
      { text: '.', bold: false },
    ])
    expect(overviewSegments('Plain.')).toEqual([{ text: 'Plain.', bold: false }])
    expect(overviewSegments('A ** lone')).toEqual([{ text: 'A ** lone', bold: false }])
  })

  it('puts state prompts first, fills with fallbacks and drops repeats', () => {
    expect(homePrompts(['Quiz me on §9', 'B'], ['B', 'C', 'D', 'E'])).toEqual([
      'Quiz me on §9',
      'B',
      'C',
      'D',
    ])
    expect(homePrompts([], ['A', 'B'])).toEqual(['A', 'B'])
  })

  it('routes rows to the Reader and Review, and leaves repo rows to act in place', () => {
    const reading: PickUpRowDto = {
      kind: 'continue',
      label: 'Continue: Ch. 6 §9 The statx() System Call',
      detail: null,
      bookId: 'book',
      chapter: 'ch06',
      section: 'the-statx-system-call',
      block: 'b1a2b3c',
      progress: 0.5,
    }
    expect(rowRoute(reading)).toEqual({
      view: 'book',
      bookId: 'book',
      chapter: 'ch06',
      section: 'the-statx-system-call',
      at: { block: 'b1a2b3c' },
    })
    expect(rowRoute({ ...reading, section: null })).toMatchObject({ section: null, at: null })
    expect(
      rowRoute({
        kind: 'review',
        label: 'Quiz',
        detail: null,
        artifactId: 'q1',
        reason: 'new',
      }),
    ).toEqual({ view: 'review', artifactId: 'q1' })
    expect(
      rowRoute({
        kind: 'repo',
        label: 'sysprog',
        detail: null,
        sourceId: 'sysprog',
        uncommitted: 1,
        commitsThisWeek: 0,
      }),
    ).toBeNull()
  })
})
