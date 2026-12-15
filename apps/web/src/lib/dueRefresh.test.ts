import { withTimeZone } from '@corvus/testing/time'
import { describe, expect, it } from 'vitest'
import { msUntilNextDay, refreshDelay } from './dueRefresh.ts'

const NOW = Date.parse('2026-12-15T10:00:00.000Z')
const at = (ms: number) => new Date(NOW + ms).toISOString()

describe('refreshDelay', () => {
  it('waits until just after the earliest due time', () => {
    expect(refreshDelay([at(90_000), at(30_000), null, undefined], NOW)).toBe(31_000)
  })

  it('has nothing to wait for without a due time', () => {
    expect(refreshDelay([], NOW)).toBe(false)
    expect(refreshDelay([null, undefined, 'not a date'], NOW)).toBe(false)
  })

  it('backs off when the due time already passed on this clock', () => {
    expect(refreshDelay([at(-5_000)], NOW)).toBe(60_000)
    expect(refreshDelay([at(0)], NOW)).toBe(60_000)
  })

  it('looks again within hours when the next due time is days away', () => {
    expect(refreshDelay([at(3 * 24 * 60 * 60_000)], NOW)).toBe(6 * 60 * 60_000)
  })
})

describe('msUntilNextDay', () => {
  it('counts to the next local midnight', () => {
    withTimeZone('America/Los_Angeles', () => {
      expect(msUntilNextDay(new Date(2026, 11, 15, 23, 59, 30))).toBe(30_000)
      expect(msUntilNextDay(new Date(2026, 11, 15, 0, 0, 0))).toBe(24 * 60 * 60_000)
    })
  })

  it('follows a day shortened by a clock change', () => {
    withTimeZone('America/Los_Angeles', () => {
      // Clocks skip 2:00 to 3:00 on Mar 8 2026, so that day has 23 hours.
      expect(msUntilNextDay(new Date(2026, 2, 8, 0, 30))).toBe(22.5 * 60 * 60_000)
    })
  })
})
