import type {
  ActivityDayDetailDto,
  ActivityDayDto,
  StudyActivityDto,
} from '@corvus/shared/study-activity'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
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
        screen.getByRole('toolbar', {
          name: 'Studied on 3 of the last 84 days. 2-day streak, nothing yet today. Choose a day to see what was studied.',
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

  it('opens a day from the grid by click or keyboard and links to what was studied', async () => {
    await page.viewport(1440, 900)
    const yesterday = daysBack(1)
    const detail: ActivityDayDetailDto = {
      date: yesterday,
      decks: [{ id: 'deck-1', title: 'Disk terms', cards: 24 }],
      quizzes: [
        {
          id: 'quiz-1',
          title: 'Files quiz',
          scores: [
            { right: 2, questions: 4 },
            { right: 4, questions: 4 },
          ],
        },
      ],
      recalls: [
        {
          bookId: 'os',
          bookTitle: 'Operating Systems',
          chapter: 'ch06',
          file: 'ch06/01-disks.md',
          sectionTitle: 'Disks',
          outcome: 'partial',
        },
      ],
      sections: [
        {
          bookId: 'os',
          bookTitle: 'Operating Systems',
          chapter: null,
          file: 'ch06/09-gone.md',
          sectionTitle: null,
        },
      ],
    }
    const turns: string[] = []
    const api = createFakeApi({
      activity: activityFixture(),
      activityDays: { [yesterday]: detail },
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
    const day = screen.getByRole('button', { name: /: 24 cards, 1 quiz$/ })
    await expect.element(day).toHaveAttribute('tabindex', '0')
    await day.click()
    await expect.element(day).toHaveAttribute('aria-pressed', 'true')

    const opened = screen.getByRole('region', { name: /^Studied on / })
    await expect
      .element(opened.getByRole('link', { name: 'Disk terms' }))
      .toHaveAttribute('href', '#/n/default/review/deck-1')
    await expect.element(opened.getByText('Disk terms · 24 cards')).toBeVisible()
    await expect.element(opened.getByText('Files quiz · 2/4, then 4/4')).toBeVisible()
    await expect
      .element(opened.getByRole('link', { name: 'Disks' }))
      .toHaveAttribute('href', '#/n/default/read/os/ch06/disks')
    await expect.element(opened.getByText('Disks · recalled in part')).toBeVisible()
    await expect.element(opened.getByText('A section no longer in the book')).toBeVisible()
    const dayCalls = api.calls.filter(
      (c) => c.pathname === `/api/notebooks/default/activity/${yesterday}`,
    )
    expect(new URLSearchParams(dayCalls[0]?.search).get('tz')).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    )

    await opened.getByRole('button', { name: 'Quiz me on this day' }).click()
    await expect.poll(() => turns.length).toBe(1)
    const sent = turns[0] ?? ''
    expect(sent).toMatch(
      /^About `os:ch06\/01-disks\.md` \(Disks\):\n\nQuiz me on what I studied on /,
    )
    expect(sent).toContain('Sections:\n1. Disks · recalled in part\n')
    expect(sent).toContain('Flashcards rated: Disk terms [deck-1] (24 cards)')
    expect(sent).toContain('Quizzes taken: Files quiz [quiz-1] (2/4, then 4/4)')
    expect(sent).not.toContain('09-gone')
    await expect.element(opened.getByRole('button', { name: 'Asked in chat' })).toBeDisabled()

    day.element().focus()
    await userEvent.keyboard('{ArrowUp}')
    const before = screen.getByRole('button', { name: /: 6 cards, 1 recall check$/ })
    await expect.element(before).toHaveFocus()
    await expect.element(before).toHaveAttribute('tabindex', '0')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Nothing studied this day.')).toBeVisible()

    await userEvent.keyboard('{Escape}')
    await expect.element(screen.getByText('Nothing studied this day.')).not.toBeInTheDocument()
    await expect.element(before).toHaveFocus()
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
