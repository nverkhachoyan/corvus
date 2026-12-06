import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeFlashcardsArtifact, makeQuizArtifact } from '../../test/fakeApi.ts'

describe('Study flows', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('runs a quiz with keyboard and mouse, I dont know, results, and Retake missed', async () => {
    await page.viewport(1440, 900)
    const quiz = makeQuizArtifact({
      id: 'q1',
      title: 'Systems quiz',
      payload: {
        questions: [
          {
            prompt: 'Question one: what does fsync flush?',
            choices: ['Stdio buffer', 'Page cache to disk', 'CPU cache'],
            answer: 1,
            explanation: 'fsync flushes kernel buffers.',
            citations: [],
          },
          {
            prompt: 'Question two: which flag is read-only?',
            choices: ['O_RDONLY', 'O_WRONLY', 'O_RDWR'],
            answer: 0,
            explanation: 'O_RDONLY opens for reading.',
            citations: [],
          },
          {
            prompt: 'Question three: what returns EOF on read(2)?',
            choices: ['Return value 0', 'Return value -1', 'EINTR'],
            answer: 0,
            explanation: 'read(2) returns 0 at end of file.',
            citations: [],
          },
        ],
      },
    })
    const api = createFakeApi({ artifacts: [quiz] })
    restoreApi = api.install()
    window.location.hash = '#/review/q1'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Systems quiz' })).toBeVisible()
    await screen.getByRole('button', { name: 'Start quiz' }).click()

    // Q1: select choice 2 (index 1, correct) via keyboard '2', then Enter to Check, Enter to Continue
    await expect.element(screen.getByText('Question one: what does fsync flush?')).toBeVisible()
    await userEvent.keyboard('2')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Correct', { exact: true })).toBeVisible()
    await expect.element(screen.getByText('fsync flushes kernel buffers.')).toBeVisible()
    await userEvent.keyboard('{Enter}')

    // Q2: click wrong choice, Check, Continue
    await expect.element(screen.getByText('Question two: which flag is read-only?')).toBeVisible()
    await screen.getByRole('radio', { name: 'O_WRONLY' }).click()
    await screen.getByRole('button', { name: 'Check' }).click()
    await expect.element(screen.getByText('Not quite')).toBeVisible()
    await screen.getByRole('button', { name: 'Continue' }).click()

    // Q3: click "I don't know", then "See results"
    await expect
      .element(screen.getByText('Question three: what returns EOF on read(2)?'))
      .toBeVisible()
    await screen.getByRole('button', { name: "I don't know" }).click()
    await expect.element(screen.getByText("Here's the answer")).toBeVisible()
    await screen.getByRole('button', { name: 'See results' }).click()

    // Results screen: 1/3, attempt posted once, Retake 2 missed button available
    await expect.element(screen.getByText('/3')).toBeVisible()
    expect(
      api.calls.filter((c) => c.method === 'POST' && c.pathname === '/api/artifacts/q1/attempts')
        .length,
    ).toBe(1)

    const retakeBtn = screen.getByRole('button', { name: 'Retake 2 missed' })
    await expect.element(retakeBtn).toBeVisible()
    await retakeBtn.click()

    // Practice round covers Q2 and Q3 only; answer both right via '1' + Enter
    await expect.element(screen.getByText('Question two: which flag is read-only?')).toBeVisible()
    await userEvent.keyboard('1')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Correct', { exact: true })).toBeVisible()
    await userEvent.keyboard('{Enter}')

    await expect
      .element(screen.getByText('Question three: what returns EOF on read(2)?'))
      .toBeVisible()
    await userEvent.keyboard('1')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Correct', { exact: true })).toBeVisible()
    await userEvent.keyboard('{Enter}')

    await expect.element(screen.getByText('All correct')).toBeVisible()
    await expect.element(screen.getByText('Practice round, not saved')).toBeVisible()
    expect(
      api.calls.filter((c) => c.method === 'POST' && c.pathname === '/api/artifacts/q1/attempts')
        .length,
    ).toBe(1)
  })

  it('reveals deck cards with Space, rates Again / Got it, and shows end-of-pass list', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({
      id: 'd1',
      title: 'Syscalls deck',
    })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Syscalls deck' })).toBeVisible()
    await screen.getByRole('button', { name: 'Practice all' }).click()

    // Card 1: Space reveals back, then click Again
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await userEvent.keyboard(' ')
    await expect
      .element(screen.getByText('A blocking syscall was interrupted by a signal handler.'))
      .toBeVisible()
    await screen.getByRole('button', { name: 'Again' }).click()

    // Card 2: Space reveals back, then click Got it
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard(' ')
    await expect.element(screen.getByText(/Closes the file descriptor/)).toBeVisible()
    await screen.getByRole('button', { name: 'Got it' }).click()

    // End of pass: 1/2, "To go over again" lists card 1, and "Review 1 again" button
    await expect.element(screen.getByText('/2')).toBeVisible()
    await expect.element(screen.getByRole('heading', { name: 'To go over again' })).toBeVisible()
    await expect.element(screen.getByText('What does EINTR mean?')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Review 1 again' })).toBeVisible()

    // The full pass is kept: the cover says how it went.
    await expect.poll(() => api.artifacts[0]?.attempts[0]?.answers).toEqual([0, 1])
    await screen.getByRole('button', { name: 'Done' }).click()
    await expect.element(screen.getByText(/Knew 1\/2 · /)).toBeVisible()
  })

  it('runs FSRS due review for a deck, re-queues Again cards, and persists ratings', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Syscalls deck' })).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Review 2 due' })).toBeVisible()
    await screen.getByRole('button', { name: 'Review 2 due' }).click()

    // Card 1: Space reveals, click Again -> re-queued after card 2
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await userEvent.keyboard(' ')
    await screen.getByRole('button', { name: /Again/ }).click()

    // Card 2: Space reveals, press '3' (Good)
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('3')

    // Re-queued Card 1 comes back as Learning; press Space then '4' (Easy)
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await expect.element(screen.getByText('Learning', { exact: true })).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('4')

    // Session complete: 2 cards reviewed, 3 FSRS review POSTs made
    await expect.element(screen.getByText('Cards reviewed')).toBeVisible()
    expect(
      api.calls.filter(
        (c) => c.method === 'POST' && /^\/api\/artifacts\/d1\/cards\/\d+\/review$/.test(c.pathname),
      ).length,
    ).toBe(3)

    // Done returns to deck cover, now caught up
    await screen.getByRole('button', { name: 'Done' }).click()
    await expect.element(screen.getByText(/All caught up/)).toBeVisible()
  })

  it('opens the notebook-wide daily due queue from the Library and completes it', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'

    const screen = await render(<App />)
    const dailyBtn = screen.getByRole('button', { name: /Daily review/ })
    await expect.element(dailyBtn).toBeVisible()
    await expect.element(dailyBtn.getByText('2 cards due')).toBeVisible()
    await dailyBtn.click()

    await expect.element(screen.getByRole('heading', { name: '2 cards due' })).toBeVisible()
    await screen.getByRole('button', { name: 'Start daily review' }).click()

    // Card 1: shows deck title, reveal & rate Good
    await expect.element(screen.getByText('Syscalls deck').first()).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('3')

    // Card 2: reveal & rate Easy
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('4')

    await expect.element(screen.getByText('Cards reviewed')).toBeVisible()
    await screen.getByRole('button', { name: 'Done' }).click()
    await expect.element(screen.getByRole('heading', { name: 'All caught up' })).toBeVisible()
  })
  it('opens the companion full screen over Review from its own header on a phone', async () => {
    await page.viewport(390, 844)
    const quiz = makeQuizArtifact({ id: 'q1', title: 'Phone quiz' })
    const api = createFakeApi({ artifacts: [quiz] })
    restoreApi = api.install()
    window.location.hash = '#/review/q1'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Phone quiz' })).toBeVisible()
    await screen.getByRole('button', { name: 'Chat', exact: true }).click()

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await expect.element(panel).toBeVisible()
    expect(panel.element().getBoundingClientRect().width).toBe(390)
    await expect
      .element(panel.getByRole('tab', { name: 'Chat' }))
      .toHaveAttribute('aria-selected', 'true')
    await expect.element(panel.getByRole('combobox', { name: 'Side chat' })).toBeVisible()
  })
})
