import { describe, expect, it } from 'vitest'
import {
  EMPTY_LINE_SELECTION,
  formatLineRangeLabel,
  lineRangeCount,
  selectLine,
} from './lineSelection.logic.ts'

describe('selectLine', () => {
  it('selects a single line and toggles it off when clicked again', () => {
    const first = selectLine(EMPTY_LINE_SELECTION, 10, 'click')
    expect(first).toEqual({ anchor: 10, range: { start: 10, end: 10 } })

    const cleared = selectLine(first, 10, 'click')
    expect(cleared).toEqual(EMPTY_LINE_SELECTION)
  })

  it('extends a range forward and backward with Shift+click while keeping the anchor', () => {
    const anchored = selectLine(EMPTY_LINE_SELECTION, 10, 'click')

    const forward = selectLine(anchored, 15, 'extend')
    expect(forward).toEqual({ anchor: 10, range: { start: 10, end: 15 } })

    const backward = selectLine(forward, 4, 'extend')
    expect(backward).toEqual({ anchor: 10, range: { start: 4, end: 10 } })
  })

  it('starts a single-line selection on Shift+click when no anchor exists', () => {
    const selected = selectLine(EMPTY_LINE_SELECTION, 7, 'extend')
    expect(selected).toEqual({ anchor: 7, range: { start: 7, end: 7 } })
  })

  it('replaces a multi-line range with a single line on plain click', () => {
    const ranged = selectLine(selectLine(EMPTY_LINE_SELECTION, 5, 'click'), 12, 'extend')
    const clickedInside = selectLine(ranged, 5, 'click')
    expect(clickedInside).toEqual({ anchor: 5, range: { start: 5, end: 5 } })
  })
})

describe('selectLine on a touch screen', () => {
  it('extends a picked line to a range with a second tap and clears a picked line on a tap', () => {
    const picked = selectLine(EMPTY_LINE_SELECTION, 10, 'tap')
    expect(picked).toEqual({ anchor: 10, range: { start: 10, end: 10 } })

    expect(selectLine(picked, 4, 'tap')).toEqual({ anchor: 10, range: { start: 4, end: 10 } })
    expect(selectLine(picked, 10, 'tap')).toEqual(EMPTY_LINE_SELECTION)
  })

  it('starts over at the tapped line once a range is picked', () => {
    const ranged = selectLine(selectLine(EMPTY_LINE_SELECTION, 3, 'tap'), 9, 'tap')
    expect(selectLine(ranged, 20, 'tap')).toEqual({ anchor: 20, range: { start: 20, end: 20 } })
    expect(selectLine(ranged, 3, 'tap')).toEqual({ anchor: 3, range: { start: 3, end: 3 } })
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
