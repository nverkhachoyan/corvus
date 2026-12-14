import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeMessage, makeThread } from '../../test/fakeApi.ts'

describe('Thread switcher', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  function install() {
    const api = createFakeApi({
      threads: [
        makeThread({ id: 't1', title: 'First chat' }),
        makeThread({ id: 't2', title: 'Second chat' }),
      ],
      messagesByThread: {
        t1: [makeMessage({ id: 1, threadId: 't1', role: 'assistant', content: 'First body.' })],
        t2: [makeMessage({ id: 2, threadId: 't2', role: 'assistant', content: 'Second body.' })],
      },
    })
    restoreApi = api.install()
    return api
  }

  it('switches, renames and starts chats from the title popover', async () => {
    await page.viewport(1440, 900)
    const api = install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    const trigger = screen.getByRole('button', { name: 'First chat, switch chat' })
    await trigger.click()
    const switcher = page.getByRole('dialog', { name: 'Chats' })
    const current = switcher.getByRole('button', { name: /^First chat/ })
    await expect.element(current).toHaveAttribute('aria-current', 'page')

    await switcher.getByRole('button', { name: /^Second chat/ }).click()
    await expect.element(screen.getByText('Second body.')).toBeVisible()
    expect(window.location.hash).toBe('#/n/default/chat/t2')
    expect(document.querySelector('.switcher-popup')).toBeNull()

    // Row actions are click-through until the row is hovered or focused, and a hover can be lost
    // before the click lands, so reach Rename from the keyboard.
    await screen.getByRole('button', { name: 'Second chat, switch chat' }).click()
    const firstRow = switcher.getByRole('button', { name: /^First chat/ })
    await expect.element(firstRow).toBeVisible()
    firstRow.element().focus()
    await userEvent.keyboard('{Tab}')
    const rename = switcher.getByRole('button', { name: 'Rename First chat' })
    await expect.element(rename).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const input = switcher.getByRole('textbox', { name: 'Rename chat' })
    await input.fill('Renamed chat')
    await userEvent.keyboard('{Enter}')
    await expect
      .poll(() => api.calls.some((c) => c.method === 'PATCH' && c.pathname === '/api/threads/t1'))
      .toBe(true)

    // New chat from the popover.
    await switcher.getByRole('button', { name: 'New chat' }).click()
    await expect.poll(() => window.location.hash).toBe('#/n/default/chat')
  })

  it('is a bottom sheet on a phone', async () => {
    await page.viewport(390, 844)
    install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'First chat, switch chat' }).click()
    await expect.element(screen.getByRole('dialog', { name: 'Chats' })).toBeVisible()
    expect(document.querySelector('.switcher-sheet')).not.toBeNull()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Second chat/ })
      .click()
    await expect.element(screen.getByText('Second body.')).toBeVisible()
    await expect.element(screen.getByRole('dialog', { name: 'Chats' })).not.toBeInTheDocument()
  })
})
