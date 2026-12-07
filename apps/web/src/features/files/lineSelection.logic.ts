import type { LineRange } from '@corvus/client/refs'

export type LineSelectionState = {
  readonly range: LineRange | null
  readonly anchor: number | null
}

export const EMPTY_LINE_SELECTION: LineSelectionState = {
  range: null,
  anchor: null,
}

export function selectLine(
  state: LineSelectionState,
  lineNumber: number,
  shiftKey: boolean,
): LineSelectionState {
  if (shiftKey && state.anchor !== null) {
    return {
      anchor: state.anchor,
      range: {
        start: Math.min(state.anchor, lineNumber),
        end: Math.max(state.anchor, lineNumber),
      },
    }
  }
  if (state.range && state.range.start === lineNumber && state.range.end === lineNumber) {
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
