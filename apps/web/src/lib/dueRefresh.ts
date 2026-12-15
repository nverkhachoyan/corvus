import { useSyncExternalStore } from 'react'
import { localDate } from './time.ts'

const SETTLE_MS = 1_000
// A due time already past on this device means the server's clock runs behind it: don't spin.
const PASSED_RETRY_MS = 60_000
const MAX_DELAY_MS = 6 * 60 * 60_000

/**
 * How long until the earliest of these due times passes, for a query's `refetchInterval`, so
 * cards and recalls show up when they fall due in a tab that stays open. False with none.
 */
export function refreshDelay(
  dueAts: Iterable<string | null | undefined>,
  nowMs: number = Date.now(),
): number | false {
  let earliest = Number.POSITIVE_INFINITY
  for (const at of dueAts) {
    const ms = at ? Date.parse(at) : Number.NaN
    if (ms < earliest) earliest = ms
  }
  if (earliest === Number.POSITIVE_INFINITY) return false
  if (earliest <= nowMs) return PASSED_RETRY_MS
  return Math.min(MAX_DELAY_MS, earliest - nowMs + SETTLE_MS)
}

export function msUntilNextDay(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return next.getTime() - now.getTime()
}

function subscribeToDay(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(check, Math.min(msUntilNextDay(new Date()) + SETTLE_MS, MAX_DELAY_MS))
  }
  // Timers stall while the device sleeps, so coming back to the tab checks the day too.
  const check = () => {
    onChange()
    arm()
  }
  arm()
  document.addEventListener('visibilitychange', check)
  window.addEventListener('focus', check)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('focus', check)
  }
}

/** This device's calendar day (YYYY-MM-DD), re-rendering when it turns. */
export function useLocalDay(): string {
  return useSyncExternalStore(subscribeToDay, () => localDate())
}
