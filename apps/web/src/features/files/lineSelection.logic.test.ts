import { describe, expect, it } from 'vitest'
import {
  EMPTY_LINE_SELECTION,
  formatLineRangeLabel,
  lineRangeCount,
  selectLine,
} from './lineSelection.logic.ts'

describe('selectLine', () => {
  it('selects a single line and toggles it off when clicked again', () => {
    const first = selectLine(EMPTY_LINE_SELECTION, 10, false)
    expect(first).toEqual({ anchor: 10, range: { start: 10, end: 10 } })

    const cleared = selectLine(first, 10, false)
    expect(cleared).toEqual(EMPTY_LINE_SELECTION)
  })

  it('extends a range forward and backward with Shift+click while keeping the anchor', () => {
    const anchored = selectLine(EMPTY_LINE_SELECTION, 10, false)

    const forward = selectLine(anchored, 15, true)
    expect(forward).toEqual({ anchor: 10, range: { start: 10, end: 15 } })

    const backward = selectLine(forward, 4, true)
    expect(backward).toEqual({ anchor: 10, range: { start: 4, end: 10 } })
  })

  it('starts a single-line selection on Shift+click when no anchor exists', () => {
    const selected = selectLine(EMPTY_LINE_SELECTION, 7, true)
    expect(selected).toEqual({ anchor: 7, range: { start: 7, end: 7 } })
  })

  it('replaces a multi-line range with a single line on plain click', () => {
    const ranged = selectLine(selectLine(EMPTY_LINE_SELECTION, 5, false), 12, true)
    const clickedInside = selectLine(ranged, 5, false)
    expect(clickedInside).toEqual({ anchor: 5, range: { start: 5, end: 5 } })
  })
})

describe('range formatting', () => {
  it('formats single and multi-line labels and counts', () => {
    expect(formatLineRangeLabel({ start: 8, end: 8 })).toBe('L8')
    expect(lineRangeCount({ start: 8, end: 8 })).toBe(1)

    expect(formatLineRangeLabel({ start: 8, end: 14 })).toBe('L8–14')
    expect(lineRangeCount({ start: 8, end: 14 })).toBe(7)
  })
})
