import { describe, expect, it, vi } from 'vitest'
import {
  RELOAD_WINDOW_MS,
  reloadForStaleBuild,
  shouldReloadForStaleBuild,
} from './staleBuild.logic.ts'

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value)
    },
  }
}

describe('shouldReloadForStaleBuild', () => {
  it('reloads when there was no recent reload', () => {
    expect(shouldReloadForStaleBuild(null, 1_000_000)).toBe(true)
    expect(shouldReloadForStaleBuild('1000', 1000 + RELOAD_WINDOW_MS + 1)).toBe(true)
    expect(shouldReloadForStaleBuild('garbage', 1_000_000)).toBe(true)
  })

  it('does not reload again inside the window', () => {
    expect(shouldReloadForStaleBuild('1000', 1000 + RELOAD_WINDOW_MS - 1)).toBe(false)
  })

  it('reloads when the stored time is in the future (clock changed)', () => {
    expect(shouldReloadForStaleBuild('5000', 1000)).toBe(true)
  })
})

describe('reloadForStaleBuild', () => {
  it('reloads once, then stops while the new page keeps failing', () => {
    const storage = memoryStorage()
    const reload = vi.fn()
    let now = 10_000

    expect(reloadForStaleBuild({ storage, now: () => now, reload })).toBe(true)
    now += 2_000
    expect(reloadForStaleBuild({ storage, now: () => now, reload })).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)

    now += RELOAD_WINDOW_MS
    expect(reloadForStaleBuild({ storage, now: () => now, reload })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does nothing without session storage, since it could not stop a loop', () => {
    const reload = vi.fn()
    expect(reloadForStaleBuild({ storage: null, now: () => 0, reload })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})
