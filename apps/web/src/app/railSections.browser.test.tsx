import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { createFakeApi, makeThread } from '../test/fakeApi.ts'
import { App } from './App.tsx'

describe('Rail sections', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  function install() {
    const api = createFakeApi({ threads: [makeThread({ id: 't1', title: 'Chapter 6 review' })] })
    restoreApi = api.install()
  }

  it('opens Sources and Chats independently on a wide screen, with a split between them', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)

    const sources = screen.getByRole('button', { name: /^Sources/ })
    const chats = screen.getByRole('button', { name: /^Chats/ })
    await expect.element(sources).toHaveAttribute('aria-expanded', 'true')
    await expect.element(chats).toHaveAttribute('aria-expanded', 'true')
    await expect.element(screen.getByRole('button', { name: /^Chapter 6 review/ })).toBeVisible()

    // The split handle moves with the keyboard and is remembered.
    const handle = screen.getByRole('separator', { name: 'Resize Sources and Chats' })
    await expect.element(handle).toHaveAttribute('aria-valuenow', '60')
    const handleEl = handle.element()
    if (handleEl instanceof HTMLElement) handleEl.focus()
    await userEvent.keyboard('{ArrowUp}')
    await expect.element(handle).toHaveAttribute('aria-valuenow', '55')
    expect(localStorage.getItem('corvus.railSplit')).toBe('0.55')

    // Closing one gives the other the whole height; no handle then.
    await sources.click()
    await expect.element(sources).toHaveAttribute('aria-expanded', 'false')
    await expect.element(chats).toHaveAttribute('aria-expanded', 'true')
    await expect.element(handle).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('corvus.railSections') ?? '{}')).toMatchObject({
      sources: false,
      chats: true,
    })
  })

  it('shows one section at a time in the phone drawer', async () => {
    await page.viewport(390, 844)
    install()
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open navigation' }).click()

    const sources = screen.getByRole('button', { name: /^Sources/ })
    const chats = screen.getByRole('button', { name: /^Chats/ })
    await expect.element(sources).toHaveAttribute('aria-expanded', 'true')
    await expect.element(chats).toHaveAttribute('aria-expanded', 'false')

    await chats.click()
    await expect.element(chats).toHaveAttribute('aria-expanded', 'true')
    await expect.element(sources).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelector('.rail-split-handle')).toBeNull()

    // Picking a chat closes the drawer.
    await screen.getByRole('button', { name: /^Chapter 6 review/ }).click()
    expect(window.location.hash).toBe('#/chat/t1')
    expect(document.getElementById('app-left-rail')?.dataset.rail).toBe('drawer-closed')
  })
})
