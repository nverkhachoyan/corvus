// Node applies a runtime change to process.env.TZ at once, process-wide; Vitest's default forks
// pool gives each test file its own process, so the switch can't leak into another file.
export function withTimeZone<T>(zone: string, run: () => T): T {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    const active = Intl.DateTimeFormat().resolvedOptions().timeZone
    const wanted = Intl.DateTimeFormat(undefined, { timeZone: zone }).resolvedOptions().timeZone
    if (active !== wanted) throw new Error(`time zone ${zone} did not take effect (got ${active})`)
    const result = run()
    if (result instanceof Promise) {
      throw new Error(
        'withTimeZone takes a synchronous callback; the zone would leak across awaits',
      )
    }
    return result
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}
