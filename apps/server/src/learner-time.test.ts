import { describe, expect, it } from 'vitest'
import { dateIn, knownTimeZone, startOfDateIn, weekdayDateIn } from './learner-time.ts'

// 4 PM on Monday Dec 14 in California is already Tuesday in UTC and in Kiritimati.
const LA_AFTERNOON = new Date('2026-12-15T00:00:00.000Z')

describe('knownTimeZone', () => {
  it('keeps zones this runtime knows and drops the rest', () => {
    expect(knownTimeZone('America/Los_Angeles')).toBe('America/Los_Angeles')
    expect(knownTimeZone('UTC')).toBe('UTC')
    expect(knownTimeZone('Mars/Olympus_Mons')).toBeNull()
    expect(knownTimeZone('')).toBeNull()
    expect(knownTimeZone(undefined)).toBeNull()
    expect(knownTimeZone(`Europe/${'x'.repeat(200)}`)).toBeNull()
  })
})

describe('dateIn', () => {
  it('reads the calendar date on the learner clock', () => {
    expect(dateIn(LA_AFTERNOON, 'America/Los_Angeles')).toBe('2026-12-14')
    expect(dateIn(LA_AFTERNOON, 'UTC')).toBe('2026-12-15')
    expect(dateIn(LA_AFTERNOON, 'Pacific/Kiritimati')).toBe('2026-12-15')
    expect(dateIn(LA_AFTERNOON, 'Pacific/Pago_Pago')).toBe('2026-12-14')
    expect(weekdayDateIn(LA_AFTERNOON, 'America/Los_Angeles')).toBe('Monday 2026-12-14')
    expect(weekdayDateIn(LA_AFTERNOON, 'Pacific/Kiritimati')).toBe('Tuesday 2026-12-15')
  })

  it('reads midnight as the start of the new day', () => {
    expect(dateIn(new Date('2026-12-14T08:00:00.000Z'), 'America/Los_Angeles')).toBe('2026-12-14')
    expect(dateIn(new Date('2026-12-14T07:59:59.000Z'), 'America/Los_Angeles')).toBe('2026-12-13')
  })
})

describe('startOfDateIn', () => {
  it('finds midnight on the learner clock, in and out of daylight saving', () => {
    expect(startOfDateIn('2026-12-14', 'America/Los_Angeles').toISOString()).toBe(
      '2026-12-14T08:00:00.000Z',
    )
    expect(startOfDateIn('2026-07-04', 'America/Los_Angeles').toISOString()).toBe(
      '2026-07-04T07:00:00.000Z',
    )
    expect(startOfDateIn('2026-12-15', 'Pacific/Kiritimati').toISOString()).toBe(
      '2026-12-14T10:00:00.000Z',
    )
    expect(startOfDateIn('2026-12-15', 'UTC').toISOString()).toBe('2026-12-15T00:00:00.000Z')
  })

  it('handles the days daylight saving starts and ends', () => {
    expect(startOfDateIn('2026-03-08', 'America/Los_Angeles').toISOString()).toBe(
      '2026-03-08T08:00:00.000Z',
    )
    expect(startOfDateIn('2026-11-01', 'America/Los_Angeles').toISOString()).toBe(
      '2026-11-01T07:00:00.000Z',
    )
  })

  it('lands on the same date where daylight saving skips midnight', () => {
    // Cuba moves its clocks from 00:00 to 01:00, so its Mar 8, 2026 starts at 01:00.
    const start = startOfDateIn('2026-03-08', 'America/Havana')
    expect(dateIn(start, 'America/Havana')).toBe('2026-03-08')
    expect(dateIn(new Date(start.getTime() - 1000), 'America/Havana')).toBe('2026-03-07')
  })
})
