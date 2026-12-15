import { describe, expect, it } from 'vitest'
import { withTimeZone } from './time.ts'

const instant = new Date('2026-12-14T21:38:02Z')

describe('withTimeZone', () => {
  it('runs the callback in the zone and restores the previous one', () => {
    const before = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(withTimeZone('Asia/Kolkata', () => instant.getDate())).toBe(15)
    expect(withTimeZone('America/Los_Angeles', () => instant.getDate())).toBe(14)
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(before)
  })

  it('restores the zone when the callback throws', () => {
    const before = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(() =>
      withTimeZone('Pacific/Kiritimati', () => {
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(before)
  })

  it('refuses an async callback', () => {
    expect(() => withTimeZone('UTC', async () => 1)).toThrow('synchronous')
  })
})
