import type { ActivityDayDto, StudyActivityDto } from '@corvus/shared/study-activity'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { localDate } from '../../lib/time.ts'
import { createFakeApi, createSseStream, sseResponse } from '../../test/fakeApi.ts'

function daysBack(back: number): string {
  const day = new Date()
  day.setDate(day.getDate() - back)
  return localDate(day)
}

function activityFixture(): StudyActivityDto {
  const days: ActivityDayDto[] = Array.from({ length: 84 }, (_, i) => ({
    date: daysBack(83 - i),
    cards: 0,
    quizzes: 0,
    recalls: 0,
    sections: 0,
  }))
  const at = (back: number) => days[83 - back]
  Object.assign(at(1) ?? {}, { cards: 24, quizzes: 1 })
  Object.assign(at(2) ?? {}, { cards: 6, recalls: 1 })
  Object.assign(at(20) ?? {}, { sections: 2 })
  return {
    days,
    streak: 2,
    lastStudied: daysBack(1),
    summary: { days: 2, reviews: 20, remembered: 17, quizQuestions: 8, quizRight: 6 },
  }
}

describe('Daily review activity', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('shows the streak, the day grid and the last seven days, and asks the companion about the week', async () => {
    await page.viewport(1440, 900)
    const turns: string[] = []
    const api = createFakeApi({
      activity: activityFixture(),
      onPostTurn: (_threadId, body) => {
        turns.push(body.text)
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/review/due'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Activity' })).toBeVisible()
    await expect.element(screen.getByText('2-day streak, nothing yet today')).toBeVisible()
    await expect.element(screen.getByText('Studied 2 of the last 7 days')).toBeVisible()
    await expect
      .element(
        screen.getByRole('img', {
          name: 'Studied on 3 of the last 84 days. 2-day streak, nothing yet today.',
        }),
      )
      .toBeVisible()

    const busiest = document.querySelector(`[data-date="${daysBack(1)}"]`)
    expect(busiest?.getAttribute('data-level')).toBe('4')
    expect(busiest?.getAttribute('title')).toMatch(/: 24 cards, 1 quiz$/)
    expect(document.querySelector(`[data-date="${daysBack(0)}"]`)?.getAttribute('data-level')).toBe(
      '0',
    )
    expect(document.querySelectorAll('.study-activity-week').length).toBeGreaterThanOrEqual(12)

    await expect.element(screen.getByText('85%')).toBeVisible()
    await expect.element(screen.getByText('6/8')).toBeVisible()

    const activityCalls = api.calls.filter(
      (c) => c.method === 'GET' && c.pathname === '/api/notebooks/default/activity',
    )
    expect(new URLSearchParams(activityCalls[0]?.search).get('tz')).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    )

    await screen.getByRole('button', { name: 'Talk over my week' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]).toContain('How did my studying go over the last 7 days?')
    await expect.element(screen.getByRole('button', { name: 'Asked in chat' })).toBeDisabled()
  })

  it('stays out of the way before anything was studied', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({})
    restoreApi = api.install()
    window.location.hash = '#/n/default/review/due'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'All caught up' })).toBeVisible()
    await expect
      .poll(() => api.calls.some((c) => c.pathname === '/api/notebooks/default/activity'))
      .toBe(true)
    expect(document.querySelector('.study-activity')).toBeNull()
  })
})
