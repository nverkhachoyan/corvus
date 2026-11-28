import { describe, expect, it } from 'vitest'
import { dayGroup, formatShortAge } from './time.ts'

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
