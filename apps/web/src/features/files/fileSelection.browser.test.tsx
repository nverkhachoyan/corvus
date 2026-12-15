import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeFile, makeMessage, makeThread } from '../../test/fakeApi.ts'

describe('File view line selection', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('selects a line on click, a range on Shift+click, and returns to cited lines', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Code chat' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'Look at `sysprog:src/io.c#L3-5`.',
          }),
        ],
      },
      files: { 'sysprog:src/io.c': makeFile() },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' }).click()

    // Initial cited range L3–5
    await expect.element(screen.getByText('L3–5')).toBeVisible()
    await expect.element(screen.getByText('3 lines cited')).toBeVisible()

    // Click line 2 -> selects single line
    const line2 = screen.getByRole('button', { name: 'Select line 2' })
    const line6 = screen.getByRole('button', { name: 'Select line 6' })
    await line2.click()
    await expect.element(line2).toHaveAttribute('aria-pressed', 'true')
    await expect.element(screen.getByText('L2')).toBeVisible()
    await expect.element(screen.getByText('1 line selected')).toBeVisible()

    // Shift+click line 6 -> selects range L2–6
    await userEvent.keyboard('{Shift>}')
    await line6.click()
    await userEvent.keyboard('{/Shift}')

    await expect.element(screen.getByText('L2–6')).toBeVisible()
    await expect.element(screen.getByText('5 lines selected')).toBeVisible()
    for (let n = 2; n <= 6; n += 1) {
      await expect
        .element(screen.getByRole('button', { name: `Select line ${n}` }))
        .toHaveAttribute('aria-pressed', 'true')
    }

    // "Back to cited lines" clears selection and restores L3–5
    await screen.getByRole('button', { name: 'Back to cited lines' }).click()
    await expect.element(screen.getByText('L3–5')).toBeVisible()
    await expect.element(screen.getByText('3 lines cited')).toBeVisible()
    await expect.element(line2).toHaveAttribute('aria-pressed', 'false')
  })

  it('picks a range on a touch screen by tapping two line numbers', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Code chat' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'Look at `sysprog:src/io.c#L3-5`.',
          }),
        ],
      },
      files: { 'sysprog:src/io.c': makeFile() },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' }).click()
    await expect.element(screen.getByText('3 lines cited')).toBeVisible()

    const tap = (line: number) => {
      const button = screen.getByRole('button', { name: `Select line ${line}` }).element()
      button.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true }),
      )
      if (button instanceof HTMLElement) button.click()
    }

    tap(5)
    await expect.element(screen.getByText('1 line selected')).toBeVisible()
    tap(2)
    await expect.element(screen.getByText('L2–5')).toBeVisible()
    await expect.element(screen.getByText('4 lines selected')).toBeVisible()

    tap(4)
    await expect.element(screen.getByText('1 line selected')).toBeVisible()
    tap(4)
    await expect.element(screen.getByText('3 lines cited')).toBeVisible()
  })
})
