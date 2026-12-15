import type { LineRange } from '@corvus/client/refs'

export type LineSelectionState = {
  readonly range: LineRange | null
  readonly anchor: number | null
}

export const EMPTY_LINE_SELECTION: LineSelectionState = {
  range: null,
  anchor: null,
}

/** How a line number was picked: a plain click, a Shift+click, or a tap on a touch screen. */
export type LinePick = 'click' | 'extend' | 'tap'

export function selectLine(
  state: LineSelectionState,
  lineNumber: number,
  pick: LinePick,
): LineSelectionState {
  const single = state.range !== null && state.range.start === state.range.end
  const extend = pick === 'extend' || (pick === 'tap' && single && state.anchor !== lineNumber)
  if (extend && state.anchor !== null) {
    return {
      anchor: state.anchor,
      range: {
        start: Math.min(state.anchor, lineNumber),
        end: Math.max(state.anchor, lineNumber),
      },
    }
  }
  if (single && state.range?.start === lineNumber) {
    return EMPTY_LINE_SELECTION
  }
  return {
    anchor: lineNumber,
    range: { start: lineNumber, end: lineNumber },
  }
}

export function formatLineRangeLabel(range: LineRange): string {
  return range.start === range.end ? `L${range.start}` : `L${range.start}–${range.end}`
}

export function lineRangeCount(range: LineRange): number {
  return range.end - range.start + 1
}
