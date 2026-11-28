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
