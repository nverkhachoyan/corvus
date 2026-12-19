export function formatDateTime(iso: string | null): string | undefined {
  if (!iso) return undefined
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return iso
  return new Date(parsed).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function formatRelativeTime(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'Never'
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return iso

  const diffSec = Math.round((nowMs - parsed) / 1000)
  if (diffSec < 10) return 'just now'
  if (diffSec < 60) return `${diffSec}s ago`

  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`

  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`

  const diffDays = Math.floor(diffHr / 24)
  if (diffDays < 7) return `${diffDays}d ago`

  const date = new Date(parsed)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export type DayGroup = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older'

/** Buckets a timestamp by calendar day in local time, for grouping lists. */
export function dayGroup(iso: string, now: Date = new Date()): DayGroup {
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return 'Older'
  // Calendar arithmetic, not 24-hour steps: days around a daylight-saving change are 23 or 25 hours.
  const startOfDay = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime()
  if (parsed >= startOfDay(0)) return 'Today'
  if (parsed >= startOfDay(1)) return 'Yesterday'
  if (parsed >= startOfDay(7)) return 'Previous 7 days'
  return 'Older'
}

/** A short age for dense lists: `now`, `5m`, `3h`, `2d`, then `Nov 3`. */
export function formatShortAge(iso: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return ''
  const diffMin = Math.floor((nowMs - parsed) / 60_000)
  if (diffMin < 1) return 'now'
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDays = Math.floor(diffHr / 24)
  if (diffDays < 7) return `${diffDays}d`
  return new Date(parsed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** `now`'s date on this device's clock, as YYYY-MM-DD. */
export function localDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** `day` and `since` (when this device's day began) for the server's reading plans. */
export function planDayQuery(now: Date = new Date()): string {
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return new URLSearchParams({ day: localDate(now), since: since.toISOString() }).toString()
}
