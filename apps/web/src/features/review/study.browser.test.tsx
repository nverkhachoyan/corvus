import type { TurnRequest } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  makeFlashcardsArtifact,
  makeQuizArtifact,
  sseResponse,
} from '../../test/fakeApi.ts'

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

  it('rates a revealed deck card by swiping it on a touchscreen', async () => {
    await page.viewport(390, 844)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Practice all' }).click()
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await screen.getByRole('button', { name: 'Show answer' }).click()
    await expect
      .element(screen.getByText('A blocking syscall was interrupted by a signal handler.'))
      .toBeVisible()

    const swipe = (dx: number) => {
      const card = document.querySelector<HTMLElement>('.study-card')
      if (!card) throw new Error('no card')
      const box = card.getBoundingClientRect()
      const y = box.top + box.height / 2
      const x = box.left + box.width / 2
      const fire = (type: string, clientX: number) =>
        card.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            pointerType: 'touch',
            isPrimary: true,
            clientX,
            clientY: y,
          }),
        )
      fire('pointerdown', x)
      for (let step = 1; step <= 4; step++) fire('pointermove', x + (dx * step) / 4)
      fire('pointerup', x + dx)
    }

    swipe(-30)
    await expect
      .element(screen.getByText('A blocking syscall was interrupted by a signal handler.'))
      .toBeVisible()
    swipe(-300)
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await screen.getByRole('button', { name: 'Show answer' }).click()
    await expect.element(screen.getByText(/Closes the file descriptor/)).toBeVisible()
    swipe(300)

    await expect.element(screen.getByRole('heading', { name: 'To go over again' })).toBeVisible()
    await expect.poll(() => api.artifacts[0]?.attempts[0]?.answers).toEqual([0, 1])
  })

  it('asks the companion chat for a fresh quiz on what was missed', async () => {
    await page.viewport(1440, 900)
    const quiz = makeQuizArtifact({
      id: 'q2',
      title: 'Flags quiz',
      payload: {
        questions: [
          {
            prompt: 'Which flag is read-only?',
            choices: ['O_RDONLY', 'O_WRONLY', 'O_RDWR'],
            answer: 0,
            explanation: 'O_RDONLY opens for reading.',
            citations: ['sysprog:src/io.c#L1-3'],
          },
          {
            prompt: 'Which flag appends?',
            choices: ['O_APPEND', 'O_TRUNC'],
            answer: 0,
            explanation: 'O_APPEND seeks to the end before each write.',
            citations: [],
          },
        ],
      },
    })
    const turns: string[] = []
    const api = createFakeApi({
      artifacts: [quiz],
      onPostTurn: (_threadId, body) => {
        turns.push(body.text)
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/review/q2'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Start quiz' }).click()
    await expect.element(screen.getByText('Which flag is read-only?')).toBeVisible()
    await screen.getByRole('radio', { name: 'O_WRONLY' }).click()
    await screen.getByRole('button', { name: 'Check' }).click()
    await screen.getByRole('button', { name: 'Continue' }).click()
    await expect.element(screen.getByText('Which flag appends?')).toBeVisible()
    await userEvent.keyboard('1')
    await userEvent.keyboard('{Enter}')
    await screen.getByRole('button', { name: 'See results' }).click()

    await expect.element(screen.getByText('/2')).toBeVisible()
    await screen.getByRole('button', { name: 'Quiz me on these' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]).toContain('Quiz me on the questions I just missed in "Flags quiz"')
    expect(turns[0]).toContain('I picked "O_WRONLY"; the answer is "O_RDONLY"')
    expect(turns[0]).toContain('`sysprog:src/io.c#L1-3`')
    expect(turns[0]).not.toContain('Which flag appends?')
    await expect.element(screen.getByRole('button', { name: 'Asked in chat' })).toBeDisabled()
  })

  it('adds missed quiz questions to a flashcard deck', async () => {
    await page.viewport(1440, 900)
    const quiz = makeQuizArtifact({
      id: 'q3',
      title: 'Flags quiz',
      payload: {
        questions: [
          {
            prompt: 'Which flag is read-only?',
            choices: ['O_RDONLY', 'O_WRONLY'],
            answer: 0,
            explanation: 'O_RDONLY opens for reading.',
            citations: ['sysprog:src/io.c#L1-3'],
          },
          {
            prompt: 'Which flag appends?',
            choices: ['O_APPEND', 'O_TRUNC'],
            answer: 0,
            explanation: 'O_APPEND seeks to the end before each write.',
            citations: ['sysprog:src/io.c#L1-3'],
          },
        ],
      },
    })
    const api = createFakeApi({ artifacts: [quiz] })
    restoreApi = api.install()
    window.location.hash = '#/review/q3'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Start quiz' }).click()
    await screen.getByRole('radio', { name: 'O_WRONLY' }).click()
    await screen.getByRole('button', { name: 'Check' }).click()
    await screen.getByRole('button', { name: 'Continue' }).click()
    await screen.getByRole('radio', { name: 'O_TRUNC' }).click()
    await screen.getByRole('button', { name: 'Check' }).click()
    await screen.getByRole('button', { name: 'See results' }).click()

    await screen.getByRole('button', { name: 'Add 2 to flashcards' }).click()
    await expect.element(screen.getByText(/Added 2 cards to/)).toBeVisible()
    const deck = api.artifacts.find((a) => a.id === 'missed-q3')
    expect(deck?.kind === 'flashcards' && deck.payload.cards.map((c) => c.front)).toEqual([
      'Which flag is read-only?',
      'Which flag appends?',
    ])
    await screen.getByRole('button', { name: 'Missed: Flags quiz' }).click()
    await expect.element(screen.getByRole('heading', { name: 'Missed: Flags quiz' })).toBeVisible()
  })

  it('offers a fresh quiz from the flashcard pass summary', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd3', title: 'Syscalls deck' })
    const turns: string[] = []
    const api = createFakeApi({
      artifacts: [deck],
      onPostTurn: (_threadId, body) => {
        turns.push(body.text)
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/review/d3'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Practice all' }).click()
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await userEvent.keyboard(' ')
    await screen.getByRole('button', { name: 'Again' }).click()
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard(' ')
    await screen.getByRole('button', { name: 'Got it' }).click()

    await expect.element(screen.getByRole('heading', { name: 'To go over again' })).toBeVisible()
    await screen.getByRole('button', { name: 'Quiz me on these' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]).toContain('Quiz me on the flashcards I just missed in "Syscalls deck"')
    expect(turns[0]).toContain('A blocking syscall was interrupted by a signal handler.')
    expect(turns[0]).not.toContain('O_CLOEXEC')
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
  it('lists cards that slipped in daily review and turns them into a quiz', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const turns: string[] = []
    const api = createFakeApi({
      artifacts: [deck],
      flashcardSchedules: [
        {
          artifactId: 'd1',
          cardIndex: 0,
          state: 'review',
          dueAt: '2026-01-01T00:00:00.000Z',
          stability: 2,
          difficulty: 7,
          scheduledDays: 2,
          learningSteps: 0,
          reps: 9,
          lapses: 3,
          lastReviewAt: '2025-12-30T00:00:00.000Z',
          isDue: true,
        },
      ],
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
    await screen.getByRole('button', { name: 'Start daily review' }).click()

    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await expect.element(screen.getByText('Forgotten 3×')).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('1')

    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await expect.element(screen.getByText(/Forgotten \d/)).not.toBeInTheDocument()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('3')

    await expect.element(screen.getByText('Forgotten 4×')).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('3')

    await expect
      .element(screen.getByRole('heading', { name: 'Slipped this session' }))
      .toBeVisible()
    const slipped = screen.getByRole('region', { name: 'Slipped this session' })
    expect(slipped.getByRole('listitem').elements()).toHaveLength(1)
    await slipped.getByRole('button', { name: /What does/ }).click()
    await expect.element(slipped.getByText('Syscalls deck · Forgotten 4 times')).toBeVisible()

    await screen.getByRole('button', { name: 'Quiz me on these' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]).toContain('Quiz me on the flashcards I just missed in "Syscalls deck"')
    expect(turns[0]).toContain('[forgotten 4 times before]')
    expect(turns[0]).not.toContain('O_CLOEXEC')
  })

  it('answers a quiz question from memory before showing the choices', async () => {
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
        ],
      },
    })
    const turns: TurnRequest[] = []
    const api = createFakeApi({
      artifacts: [quiz],
      onPostTurn: (_threadId, body) => {
        turns.push(body)
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/review/q1'

    const screen = await render(<App />)
    await screen.getByRole('switch', { name: 'Answer before choices' }).click()
    expect(localStorage.getItem('corvus.study.answerFirst')).toBe('true')
    await screen.getByRole('button', { name: 'Start quiz' }).click()

    const box = screen.getByRole('textbox', { name: 'Your answer' })
    await expect.element(box).toHaveFocus()
    expect(screen.getByRole('radio').elements()).toHaveLength(0)
    await userEvent.keyboard('the page cache 2')
    await expect.element(box).toHaveValue('the page cache 2')
    await userEvent.keyboard('{Enter}')

    await expect.element(screen.getByRole('radio', { name: 'Page cache to disk' })).toBeVisible()
    await expect.element(screen.getByText('the page cache 2')).toBeVisible()
    await userEvent.keyboard('2')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Correct', { exact: true })).toBeVisible()
    await screen.getByRole('button', { name: 'Compare with Corvus' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]?.text).toContain('Check the answer I wrote from memory')
    expect(turns[0]?.text).toContain('My answer: the page cache 2')
    expect(turns[0]?.text).toContain('Then I picked: Page cache to disk')
    expect(turns[0]?.text).toContain('Correct answer: Page cache to disk')
    expect(turns[0]?.review).toMatchObject({ artifactId: 'q1', item: 0, revealed: true })
    expect(turns[0]?.review?.typed).toBe('the page cache 2')
    expect(turns[0]?.review?.choicesHidden).toBeUndefined()
    await screen.getByRole('button', { name: 'Continue' }).click()

    await expect.element(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('')
    await screen.getByText('Question two: which flag is read-only?').click()
    await userEvent.keyboard('1')
    expect(screen.getByRole('radio').elements()).toHaveLength(0)
    await screen.getByRole('button', { name: 'Show choices' }).click()
    await expect.element(screen.getByText('No answer written')).toBeVisible()
    await expect.element(screen.getByRole('radio', { name: 'O_RDONLY' })).toBeVisible()
    await screen.getByRole('button', { name: "I don't know" }).click()
    await expect.element(screen.getByText("Here's the answer")).toBeVisible()
    expect(screen.getByRole('button', { name: 'Compare with Corvus' }).elements()).toHaveLength(0)

    await screen.getByRole('button', { name: 'See results' }).click()
    await expect
      .poll(() => api.artifacts[0]?.attempts[0]?.typed)
      .toEqual(['the page cache 2', null])
    await screen.getByRole('button', { name: /what does fsync flush/ }).click()
    await expect.element(screen.getByText('You wrote')).toBeVisible()
    await expect.element(screen.getByText('the page cache 2')).toBeVisible()
    await expect.element(screen.getByText('You picked')).toBeVisible()
    await screen.getByRole('button', { name: /which flag is read-only/ }).click()
    expect(screen.getByText('You wrote').elements()).toHaveLength(1)
  })

  it('rates confidence when checking, then shows calibration, confident misses and lucky guesses', async () => {
    await page.viewport(1440, 900)
    const quiz = makeQuizArtifact({
      id: 'q9',
      title: 'Sureness quiz',
      payload: {
        questions: [
          {
            prompt: 'Which call flushes to disk?',
            choices: ['fflush', 'fsync'],
            answer: 1,
            explanation: 'fsync reaches the device.',
            citations: [],
          },
          {
            prompt: 'Which flag is read-only?',
            choices: ['O_RDONLY', 'O_WRONLY'],
            answer: 0,
            explanation: 'O_RDONLY opens for reading.',
            citations: [],
          },
          {
            prompt: 'What does read(2) return at EOF?',
            choices: ['0', '-1'],
            answer: 0,
            explanation: 'Zero bytes means end of file.',
            citations: [],
          },
        ],
      },
    })
    const api = createFakeApi({ artifacts: [quiz] })
    restoreApi = api.install()
    window.location.hash = '#/review/q9'

    const screen = await render(<App />)
    await screen.getByRole('switch', { name: 'Rate confidence' }).click()
    expect(localStorage.getItem('corvus.study.rateConfidence')).toBe('true')
    await screen.getByRole('button', { name: 'Start quiz' }).click()

    await expect.element(screen.getByRole('button', { name: 'Sure', exact: true })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Check', exact: true }).elements()).toHaveLength(0)
    await userEvent.keyboard('1')
    await userEvent.keyboard('j')
    await expect.element(screen.getByText('Not quite')).toBeVisible()
    await expect.element(screen.getByText(/You were sure of this one/)).toBeVisible()
    await userEvent.keyboard('{Enter}')

    await screen.getByRole('radio', { name: 'O_RDONLY' }).click()
    await screen.getByRole('button', { name: 'Guess' }).click()
    await expect.element(screen.getByText(/Right, but a guess/)).toBeVisible()
    await screen.getByRole('button', { name: 'Continue' }).click()

    await userEvent.keyboard('1')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByRole('button', { name: 'Unsure' })).toBeEnabled()
    await userEvent.keyboard('k')
    await expect.element(screen.getByText('Right, though you were unsure.')).toBeVisible()
    await screen.getByRole('button', { name: 'See results' }).click()

    const list = screen.getByRole('list', { name: 'Right by confidence' })
    const rows = list.getByRole('listitem')
    await expect.element(rows.nth(0)).toHaveTextContent('Sure 0/1 right')
    await expect.element(rows.nth(1)).toHaveTextContent('Unsure 1/1 right')
    await expect.element(rows.nth(2)).toHaveTextContent('Guess 1/1 right')
    await expect.element(screen.getByText(/1 answer you were sure of was wrong/)).toBeVisible()
    await expect.element(screen.getByText('Sure, but wrong')).toBeVisible()
    await expect.element(screen.getByText('Lucky guess')).toBeVisible()
    await expect
      .poll(() => api.artifacts[0]?.attempts[0]?.confidence)
      .toEqual(['sure', 'guess', 'unsure'])

    await screen.getByRole('button', { name: 'Add 2 to flashcards' }).click()
    await expect.element(screen.getByText(/Added 2 cards to/)).toBeVisible()

    await screen.getByRole('button', { name: 'Retake 1 missed, 1 guessed' }).click()
    await expect.element(screen.getByText('Which call flushes to disk?')).toBeVisible()
    await userEvent.keyboard('2')
    await userEvent.keyboard('j')
    await expect.element(screen.getByText('Correct', { exact: true })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('Which flag is read-only?')).toBeVisible()
    await userEvent.keyboard('1')
    await userEvent.keyboard('j')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByText('All correct')).toBeVisible()
    await expect.element(screen.getByText('Practice round, not saved')).toBeVisible()
    expect(screen.getByRole('button', { name: /^Retake/ }).elements()).toHaveLength(0)

    await screen.getByRole('button', { name: 'Done', exact: true }).click()
    await expect.element(screen.getByText(/^Last score 2\/3 · 1 lucky guess · /)).toBeVisible()
    await screen.getByRole('button', { name: 'Practice 1 missed, 1 guessed' }).click()
    await expect.element(screen.getByText('Which call flushes to disk?')).toBeVisible()
  })

  it('types an answer before turning a card, shows it beside the back and asks Corvus to compare', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const turns: TurnRequest[] = []
    const api = createFakeApi({
      artifacts: [deck],
      flashcardSchedules: [
        {
          artifactId: 'd1',
          cardIndex: 0,
          state: 'review',
          dueAt: '2026-01-01T00:00:00.000Z',
          stability: 2,
          difficulty: 7,
          scheduledDays: 2,
          learningSteps: 0,
          reps: 9,
          lapses: 3,
          lastReviewAt: '2025-12-30T00:00:00.000Z',
          isDue: true,
        },
      ],
      onPostTurn: (_threadId, body) => {
        turns.push(body)
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/review/due'

    const screen = await render(<App />)
    await screen.getByRole('switch', { name: 'Type answers' }).click()
    expect(localStorage.getItem('corvus.study.typeAnswers')).toBe('true')
    await screen.getByRole('button', { name: 'Start daily review' }).click()

    const box = screen.getByRole('textbox', { name: 'Your answer' })
    await expect.element(box).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Rework with Corvus' }).elements()).toHaveLength(0)
    await userEvent.keyboard('signal 1 z')
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}interrupted')
    await expect.element(box).toHaveValue('signal 1 z\ninterrupted')
    await userEvent.keyboard('{Enter}')

    await expect
      .element(screen.getByText('A blocking syscall was interrupted by a signal handler.'))
      .toBeVisible()
    await expect.element(screen.getByText(/signal 1 z\s+interrupted/)).toBeVisible()
    await screen.getByRole('button', { name: 'Compare with Corvus' }).click()
    await expect.poll(() => turns.length).toBe(1)
    expect(turns[0]?.text).toContain('My answer: signal 1 z\n  interrupted')
    expect(turns[0]?.text).toContain('(Again, Hard, Good or Easy)')
    expect(turns[0]?.review).toMatchObject({ artifactId: 'd1', item: 0, revealed: true })
    expect(turns[0]?.review?.typed).toBe('signal 1 z\ninterrupted')
    await expect.element(screen.getByRole('button', { name: 'Asked in chat' })).toBeDisabled()

    await screen.getByRole('button', { name: 'Rework with Corvus' }).click()
    await expect.poll(() => turns.length).toBe(2)
    expect(turns[1]?.text).toContain(
      'Rework this flashcard. I keep forgetting it (forgotten 3 times).',
    )

    await screen.getByRole('button', { name: /Good/ }).click()
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await expect.element(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('')
    await screen.getByRole('button', { name: 'Show answer' }).click()
    await expect.element(screen.getByText('No answer typed')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Compare with Corvus' }).elements()).toHaveLength(0)
  })

  it('types answers in a practice pass when the deck cover switch is on', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.study.typeAnswers', 'true')
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await expect.element(screen.getByRole('switch', { name: 'Type answers' })).toBeChecked()
    await screen.getByRole('button', { name: 'Practice all' }).click()
    await expect.element(screen.getByRole('textbox', { name: 'Your answer' })).toHaveFocus()
    await userEvent.keyboard('a signal arrived 2')
    await userEvent.keyboard('{Enter}')
    await expect
      .element(screen.getByText('A blocking syscall was interrupted by a signal handler.'))
      .toBeVisible()
    await expect.element(screen.getByText('a signal arrived 2')).toBeVisible()
    await userEvent.keyboard('2')
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await expect.element(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('')
  })

  it('shows how a deck is doing on its cover and refreshes after a review', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const inThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const api = createFakeApi({
      artifacts: [deck],
      flashcardSchedules: [
        {
          artifactId: 'd1',
          cardIndex: 0,
          state: 'review',
          dueAt: inThreeDays,
          stability: 30,
          difficulty: 5,
          scheduledDays: 30,
          learningSteps: 0,
          reps: 6,
          lapses: 1,
          lastReviewAt: '2026-01-01T00:00:00.000Z',
          isDue: false,
        },
      ],
      deckRetention: { d1: { reviews: 20, remembered: 14 } },
    })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    const progress = screen.getByRole('region', { name: 'Progress' })
    await expect.element(progress.getByText('70%')).toBeVisible()
    await expect
      .element(progress.getByText('14 of 20 reviews of cards you had learned'))
      .toBeVisible()
    await expect.element(progress.getByText(/Spaced review aims for about 90%/)).toBeVisible()
    await expect
      .element(
        progress.getByRole('img', { name: 'Cards by stage: New 1, Learning 0, Young 0, Mature 1' }),
      )
      .toBeVisible()
    await expect.element(progress.getByRole('listitem', { name: 'Today: 1 due' })).toBeVisible()

    await screen.getByRole('button', { name: 'Review 1 due' }).click()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('3')
    await screen.getByRole('button', { name: 'Done' }).click()
    await expect
      .element(
        progress.getByRole('img', { name: 'Cards by stage: New 0, Learning 1, Young 0, Mature 1' }),
      )
      .toBeVisible()
  })

  it('undoes a mis-tapped rating with Z and from the done screen', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Review 2 due' }).click()

    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('1')
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Undo Again on the last card' }))
      .toBeVisible()

    // Z brings the first card back with its answer showing, ready to re-rate.
    await userEvent.keyboard('z')
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await expect.element(screen.getByRole('button', { name: /Good/ })).toBeVisible()
    await expect.element(screen.getByText('New', { exact: true })).toBeVisible()
    await userEvent.keyboard('3')

    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('4')
    await expect.element(screen.getByText('Cards reviewed')).toBeVisible()

    await screen.getByRole('button', { name: 'Undo Easy on the last card' }).click()
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard('4')
    await expect.element(screen.getByText('Cards reviewed')).toBeVisible()

    expect(
      api.calls.filter(
        (c) =>
          c.method === 'DELETE' && /^\/api\/artifacts\/d1\/cards\/\d+\/reviews\//.test(c.pathname),
      ).length,
    ).toBe(2)
    const ratings = screen.getByRole('definition')
    await expect.element(ratings.nth(0)).toHaveTextContent('0')
    await expect.element(ratings.nth(2)).toHaveTextContent('1')
    await expect.element(ratings.nth(3)).toHaveTextContent('1')
  })

  it('drops Undo when the server refuses it because the card was rated elsewhere', async () => {
    await page.viewport(1440, 900)
    const deck = makeFlashcardsArtifact({ id: 'd1', title: 'Syscalls deck' })
    const api = createFakeApi({ artifacts: [deck] })
    restoreApi = api.install()
    window.location.hash = '#/review/d1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Review 2 due' }).click()
    await expect.element(screen.getByText(/What does/)).toBeVisible()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('1')
    await expect
      .element(screen.getByRole('button', { name: 'Undo Again on the last card' }))
      .toBeVisible()

    // Another tab rates the same card, so its Again is no longer the newest rating.
    await fetch('/api/artifacts/d1/cards/0/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 'good' }),
    })
    await userEvent.keyboard('z')

    await expect.element(screen.getByText(/That rating can't be undone anymore/)).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Undo Again on the last card' }))
      .not.toBeInTheDocument()
    await expect.element(screen.getByText(/O_CLOEXEC/)).toBeVisible()
    await userEvent.keyboard('z')
    expect(
      api.calls.filter(
        (c) =>
          c.method === 'DELETE' && /^\/api\/artifacts\/d1\/cards\/\d+\/reviews\//.test(c.pathname),
      ),
    ).toHaveLength(1)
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

  it('triggers in-place regeneration from a stale quiz notice and preserves prior attempt history', async () => {
    await page.viewport(1440, 900)
    const quizId = '0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
    const quiz = makeQuizArtifact({
      id: quizId,
      title: 'Inodes quiz',
      staleFiles: 1,
      revision: 1,
      provenance: [
        {
          sourceId: 'sysprog',
          path: 'ch06/inodes.md',
          version: 'abc1234',
          currentVersion: 'def5678',
          stale: true,
          missing: false,
        },
      ],
      attempts: [
        {
          id: 1,
          answers: [0, 1],
          score: 0.5,
          createdAt: new Date(Date.now() - 3600_000).toISOString(),
          revision: 1,
        },
      ],
      attemptCount: 1,
      lastScore: 0.5,
    })
    let turnText = ''
    const api = createFakeApi({
      artifacts: [quiz],
      onPostTurn: (_threadId, body) => {
        turnText = body.text
        // Simulate the agent regenerating the quiz in place and updating provenance.
        quiz.staleFiles = 0
        quiz.revision = 2
        quiz.updatedAt = new Date().toISOString()
        quiz.provenance = [
          {
            sourceId: 'sysprog',
            path: 'ch06/inodes.md',
            version: 'def5678',
            currentVersion: 'def5678',
            stale: false,
            missing: false,
          },
        ]
        const sse = createSseStream()
        sse.send({
          type: 'event',
          event: {
            type: 'tool_call',
            id: 'tc-1',
            name: 'save_quiz',
            input: { title: 'Inodes quiz', replaces: quizId },
          },
        })
        sse.send({
          type: 'event',
          event: {
            type: 'tool_result',
            id: 'tc-1',
            output: `Updated quiz "Inodes quiz" with 2 questions (id ${quizId}). Past attempts and review history were preserved.`,
            isError: false,
          },
        })
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = `#/review/${quizId}`

    const screen = await render(<App />)
    await expect.element(screen.getByRole('heading', { name: 'Inodes quiz' })).toBeVisible()
    await expect
      .element(screen.getByText(/A cited file has changed since this quiz was made/))
      .toBeVisible()

    // Click Regenerate from the stale notice -> opens Regenerate quiz dialog with history note
    await screen.getByRole('button', { name: 'Regenerate' }).click()
    await expect.element(screen.getByRole('heading', { name: 'Regenerate quiz' })).toBeVisible()
    await expect.element(screen.getByText(/keeping past attempts and score history/)).toBeVisible()

    // Submit regeneration -> sends turn to companion chat with replaces="<id>" and refreshes Review live
    await screen.getByRole('button', { name: 'Regenerate', exact: true }).last().click()
    await expect.poll(() => turnText).toContain(`replaces="${quizId}"`)
    expect(turnText).toContain('Inodes quiz')

    // Stale notice clears automatically, prior attempt score stays, Practice missed is hidden for prior version
    await expect
      .element(screen.getByText(/A cited file has changed since this quiz was made/))
      .not.toBeInTheDocument()
    await expect.element(screen.getByText(/Last score 1\/2/)).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: /Practice .* missed/ }))
      .not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'Details' }).click()
    await expect.element(screen.getByText(/prior version/)).toBeVisible()
    await expect.element(screen.getByText('Updated', { exact: true })).toBeVisible()
  })

  it('triggers in-place regeneration from a stale flashcard deck notice', async () => {
    await page.viewport(1440, 900)
    const deckId = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
    const deck = makeFlashcardsArtifact({
      id: deckId,
      title: 'Syscalls deck',
      staleFiles: 2,
      provenance: [
        {
          sourceId: 'sysprog',
          path: 'src/load_buf.c',
          version: 'abc1234',
          currentVersion: 'def5678',
          stale: true,
          missing: false,
        },
      ],
    })
    let turnText = ''
    const api = createFakeApi({
      artifacts: [deck],
      onPostTurn: (_threadId, body) => {
        turnText = body.text
        const sse = createSseStream()
        sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
        sse.close()
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = `#/review/${deckId}`

    const screen = await render(<App />)
    await expect
      .element(screen.getByText(/2 cited files have changed since this deck was made/))
      .toBeVisible()

    await screen.getByRole('button', { name: 'Regenerate' }).click()
    await expect
      .element(screen.getByRole('heading', { name: 'Regenerate flashcards' }))
      .toBeVisible()
    await expect
      .element(screen.getByText(/keeping past attempts and spaced-repetition scheduling/))
      .toBeVisible()

    await screen.getByRole('button', { name: 'Regenerate', exact: true }).last().click()
    await expect.poll(() => turnText).toContain(`replaces="${deckId}"`)
    expect(turnText).toContain('Syscalls deck')
  })
})
