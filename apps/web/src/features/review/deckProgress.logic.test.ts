import type { DeckProgressDto } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import { forecastDays, hasStudied, retentionSummary, stageParts } from './deckProgress.logic.ts'

function progress(overrides: Partial<DeckProgressDto> = {}): DeckProgressDto {
  return {
    stages: { new: 2, learning: 1, young: 3, mature: 4 },
    retention: { days: 30, reviews: 0, remembered: 0 },
    upcoming: { days: 7, dueAt: [] },
    ...overrides,
  }
}

const local = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).toISOString()

describe('deck progress', () => {
  it('knows whether anything has been studied', () => {
    expect(hasStudied(progress())).toBe(true)
    expect(hasStudied(progress({ stages: { new: 5, learning: 0, young: 0, mature: 0 } }))).toBe(
      false,
    )
  })

  it('lists stages in order with labels', () => {
    expect(stageParts(progress()).map((p) => `${p.label} ${p.count}`)).toEqual([
      'New 2',
      'Learning 1',
      'Young 3',
      'Mature 4',
    ])
  })

  it('buckets due times by local day, with overdue and new cards today', () => {
    const now = new Date(2026, 11, 14, 22, 0)
    const days = forecastDays(
      progress({
        upcoming: {
          days: 7,
          dueAt: [
            local(2026, 12, 10, 9),
            local(2026, 12, 14, 23, 59),
            local(2026, 12, 15, 0, 0),
            local(2026, 12, 20, 18),
            local(2026, 12, 21, 1),
          ],
        },
      }),
      now,
    )
    expect(days).toHaveLength(7)
    expect(days.map((d) => d.count)).toEqual([4, 1, 0, 0, 0, 0, 1])
    expect(days[0]?.label).toBe('Today')
    expect(days[1]?.label).toBe('Tmrw')
    expect(days[2]?.label).toBe(
      new Date(2026, 11, 16).toLocaleDateString(undefined, { weekday: 'short' }),
    )
  })

  it('summarises retention and flags a low one only with enough reviews', () => {
    expect(retentionSummary(progress())).toEqual({ kind: 'none', days: 30 })
    expect(
      retentionSummary(progress({ retention: { days: 30, reviews: 4, remembered: 1 } })),
    ).toEqual({
      kind: 'measured',
      days: 30,
      percent: 25,
      reviews: 4,
      low: false,
    })
    expect(
      retentionSummary(progress({ retention: { days: 30, reviews: 20, remembered: 15 } })),
    ).toMatchObject({ percent: 75, low: true })
    expect(
      retentionSummary(progress({ retention: { days: 30, reviews: 20, remembered: 18 } })),
    ).toMatchObject({ percent: 90, low: false })
  })
})
