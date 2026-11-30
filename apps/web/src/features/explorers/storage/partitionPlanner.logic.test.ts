import { describe, expect, it } from 'vitest'
import { seekComparison } from './partitionPlanner.logic.ts'

// The numbers the guide's "Things to try" quote for the partition planner.
describe('seekComparison', () => {
  it('gives partition 3 (slices 14–25) 5.14 ms against 8.96 ms for the whole disk', () => {
    const seek = seekComparison(14, 25)
    expect(seek.inside.toFixed(2)).toBe('5.14')
    expect(seek.whole.toFixed(2)).toBe('8.96')
  })

  it('gives a 4-slice partition 2.90 ms, not a tenth of the whole-disk seek', () => {
    const seek = seekComparison(14, 17)
    expect(seek.inside.toFixed(2)).toBe('2.90')
    expect(Math.round((seek.inside / seek.whole) * 100)).toBe(32)
  })
})
