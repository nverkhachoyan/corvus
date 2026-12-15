import type { FlashcardScheduleDto } from '@corvus/shared/artifacts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { localDate } from '../../lib/time.ts'
import { createFakeApi, makeFlashcardsArtifact } from '../../test/fakeApi.ts'

function reviewSchedule(cardIndex: number, dueAt: Date): FlashcardScheduleDto {
  return {
    artifactId: 'd1',
    cardIndex,
    state: 'review',
    dueAt: dueAt.toISOString(),
    stability: 2,
    difficulty: 5,
    scheduledDays: 2,
    learningSteps: 0,
    reps: 3,
    lapses: 0,
    lastReviewAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    isDue: false,
  }
}

describe('Study screens left open', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    vi.useRealTimers()
    restoreApi?.()
    restoreApi = null
  })

  it('shows a card on Daily review and in the Library once it falls due', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      artifacts: [makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })],
      flashcardSchedules: [
        reviewSchedule(0, new Date(Date.now() + 1_500)),
        reviewSchedule(1, new Date(Date.now() + 10 * 86_400_000)),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/review/due'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'All caught up' })).toBeVisible()

    await expect
      .element(screen.getByRole('heading', { name: '1 card due' }), { timeout: 8_000 })
      .toBeVisible()
    await screen.getByRole('tab', { name: /Library/ }).click()
    await expect
      .element(screen.getByRole('button', { name: /Daily review/ }).getByText('1 card due'))
      .toBeVisible()
  })

  it("asks for the new day's reading plans once the day turns", async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({})
    restoreApi = api.install()
    window.location.hash = '#/n/default/review/due'
    const planDays = () =>
      api.calls
        .filter((c) => c.method === 'GET' && c.pathname === '/api/notebooks/default/plans')
        .map((c) => new URLSearchParams(c.search).get('day'))

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'All caught up' })).toBeVisible()
    const today = localDate()
    expect(planDays()).toContain(today)

    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    vi.setSystemTime(tomorrow)
    window.dispatchEvent(new Event('focus'))

    await expect.poll(planDays).toContain(localDate(tomorrow))
  })
})
