import { withTimeZone } from '@corvus/testing/time'
import { describe, expect, it } from 'vitest'
import { dayGroup, formatShortAge, localDate, planDayQuery } from './time.ts'

describe('dayGroup', () => {
  const now = new Date(2026, 10, 27, 15, 0, 0)

  it('buckets by local calendar day', () => {
    expect(dayGroup(new Date(2026, 10, 27, 0, 5).toISOString(), now)).toBe('Today')
    expect(dayGroup(new Date(2026, 10, 26, 23, 59).toISOString(), now)).toBe('Yesterday')
    expect(dayGroup(new Date(2026, 10, 22, 12, 0).toISOString(), now)).toBe('Previous 7 days')
    expect(dayGroup(new Date(2026, 10, 1, 12, 0).toISOString(), now)).toBe('Older')
  })

  it('treats unparseable input as older', () => {
    expect(dayGroup('not a date', now)).toBe('Older')
  })

  it('keeps calendar days across daylight-saving changes', () => {
    withTimeZone('America/Los_Angeles', () => {
      // Clocks sprang forward on Mar 8, 2026, so that day was 23 hours long.
      const afterSpring = new Date(2026, 2, 9, 10, 0)
      expect(dayGroup(new Date(2026, 2, 8, 0, 30).toISOString(), afterSpring)).toBe('Yesterday')
      expect(dayGroup(new Date(2026, 2, 7, 23, 30).toISOString(), afterSpring)).toBe(
        'Previous 7 days',
      )
      expect(dayGroup(new Date(2026, 2, 2, 0, 30).toISOString(), afterSpring)).toBe(
        'Previous 7 days',
      )
      expect(dayGroup(new Date(2026, 2, 1, 23, 30).toISOString(), afterSpring)).toBe('Older')

      // Clocks fell back on Nov 1, 2026, so that day was 25 hours long.
      const afterFall = new Date(2026, 10, 2, 10, 0)
      expect(dayGroup(new Date(2026, 10, 1, 0, 30).toISOString(), afterFall)).toBe('Yesterday')
      expect(dayGroup(new Date(2026, 9, 31, 23, 30).toISOString(), afterFall)).toBe(
        'Previous 7 days',
      )
      expect(dayGroup(new Date(2026, 9, 26, 0, 30).toISOString(), afterFall)).toBe(
        'Previous 7 days',
      )
      expect(dayGroup(new Date(2026, 9, 25, 23, 30).toISOString(), afterFall)).toBe('Older')
    })
  })
})

describe('formatShortAge', () => {
  const now = Date.parse('2026-11-27T15:00:00Z')

  it('uses compact units', () => {
    expect(formatShortAge('2026-11-27T14:59:40Z', now)).toBe('now')
    expect(formatShortAge('2026-11-27T14:55:00Z', now)).toBe('5m')
    expect(formatShortAge('2026-11-27T12:00:00Z', now)).toBe('3h')
    expect(formatShortAge('2026-11-25T15:00:00Z', now)).toBe('2d')
  })
})

describe('planDayQuery', () => {
  it("names this device's date and when its day began", () => {
    const now = new Date(2026, 0, 5, 23, 30)
    expect(localDate(now)).toBe('2026-01-05')
    const query = new URLSearchParams(planDayQuery(now))
    expect(query.get('day')).toBe('2026-01-05')
    expect(query.get('since')).toBe(new Date(2026, 0, 5).toISOString())
  })
})
