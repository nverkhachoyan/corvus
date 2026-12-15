/**
 * The learner's clock. A zone of null means this machine's, which is right for the CLI but not
 * for a server whose zone differs from the browser that sent the turn.
 */
export type LearnerZone = string | null

const MAX_ZONE_LENGTH = 100

/** The zone's canonical IANA name when this runtime knows it, else null. */
export function knownTimeZone(zone: string | null | undefined): LearnerZone {
  if (!zone || zone.length > MAX_ZONE_LENGTH) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

type Parts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formats = new Map<string, Intl.DateTimeFormat>()

function partsIn(at: Date, zone: LearnerZone): Parts {
  const key = zone ?? ''
  let format = formats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone ?? undefined,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formats.set(key, format)
  }
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(format.formatToParts(at).find((p) => p.type === type)?.value)
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The calendar date (YYYY-MM-DD) of `at` on the learner's clock. */
export function dateIn(at: Date, zone: LearnerZone): string {
  const p = partsIn(at, zone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** "Monday 2026-12-14" for `at` on the learner's clock. */
export function weekdayDateIn(at: Date, zone: LearnerZone): string {
  const weekday = at.toLocaleDateString('en-US', { weekday: 'long', timeZone: zone ?? undefined })
  return `${weekday} ${dateIn(at, zone)}`
}

function offsetMs(at: Date, zone: LearnerZone): number {
  const p = partsIn(at, zone)
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return wall - (at.getTime() - at.getUTCMilliseconds())
}

/** The moment `date` (YYYY-MM-DD) began on the learner's clock. */
export function startOfDateIn(date: string, zone: LearnerZone): Date {
  const wallMidnight = Date.parse(`${date}T00:00:00Z`)
  const first = wallMidnight - offsetMs(new Date(wallMidnight), zone)
  const second = wallMidnight - offsetMs(new Date(first), zone)
  // Where daylight saving skips or repeats midnight, the earliest guess still on `date` is its start.
  const onDate = [first, second].filter((ms) => dateIn(new Date(ms), zone) === date)
  return new Date(onDate.length > 0 ? Math.min(...onDate) : second)
}
