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

  it('opens Sources and Chats independently on a wide screen', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)

    const sources = screen.getByRole('button', { name: /^Sources/ })
    const chats = screen.getByRole('button', { name: /^Chats/ })
    await expect.element(sources).toHaveAttribute('aria-expanded', 'true')
    await expect.element(chats).toHaveAttribute('aria-expanded', 'true')
    await expect.element(screen.getByRole('button', { name: /^Chapter 6 review/ })).toBeVisible()

    // Closing one gives the other the whole height.
    await sources.click()
    await expect.element(sources).toHaveAttribute('aria-expanded', 'false')
    await expect.element(chats).toHaveAttribute('aria-expanded', 'true')
    expect(JSON.parse(localStorage.getItem('corvus.railSections') ?? '{}')).toMatchObject({
      sources: false,
      chats: true,
    })
  })

  it('starts a new chat from the Chats section', async () => {
    await page.viewport(1440, 900)
    install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    const rail = screen.getByRole('complementary', { name: 'Navigation' })
    const thread = rail.getByRole('button', { name: /^Chapter 6 review/ })
    await expect.element(thread).toHaveAttribute('aria-current', 'page')

    const newChat = rail.getByRole('button', { name: 'New chat' })
    await expect.element(newChat).not.toHaveAttribute('aria-current')
    await newChat.click()
    await expect.element(newChat).toHaveAttribute('aria-current', 'page')
    await expect.element(thread).not.toHaveAttribute('aria-current')
  })

  it('lifts Chats up under a short source list', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)
    await expect.element(screen.getByRole('button', { name: /^Chapter 6 review/ })).toBeVisible()

    await expect
      .poll(() => document.querySelector('.rail-body')?.getAttribute('data-fit'))
      .toBe('natural')
    const sources = document.querySelector('[data-section="sources"]')
    const chats = document.querySelector('[data-section="chats"]')
    if (!sources || !chats) throw new Error('rail sections missing')
    expect(chats.getBoundingClientRect().top - sources.getBoundingClientRect().bottom).toBeLessThan(
      2,
    )
    expect(document.querySelector('.rail-split-handle')).toBeNull()
  })

  it('splits the height once both sections overflow', async () => {
    await page.viewport(1440, 500)
    const threads = Array.from({ length: 40 }, (_, i) =>
      makeThread({ id: `t${i}`, title: `Chat number ${i}` }),
    )
    restoreApi = createFakeApi({ threads }).install()
    const screen = await render(<App />)
    await expect.element(screen.getByRole('button', { name: /^Chat number 0/ })).toBeVisible()

    // One short source keeps its natural height; Chats scrolls in the rest.
    const handle = screen.getByRole('separator', { name: 'Resize Sources and Chats' })
    await expect.element(handle).toBeInTheDocument()
    const body = document.querySelector('.rail-body')
    const chats = document.querySelector('[data-section="chats"]')
    if (!body || !chats) throw new Error('rail sections missing')
    await expect
      .poll(() =>
        Math.round(body.getBoundingClientRect().bottom - chats.getBoundingClientRect().bottom),
      )
      .toBeLessThan(2)

    // The handle moves with the keyboard and is remembered.
    await expect.element(handle).toHaveAttribute('aria-valuenow', '60')
    const handleEl = handle.element()
    if (handleEl instanceof HTMLElement) handleEl.focus()
    await userEvent.keyboard('{ArrowUp}')
    await expect.element(handle).toHaveAttribute('aria-valuenow', '55')
    expect(localStorage.getItem('corvus.railSplit')).toBe('0.55')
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
    expect(window.location.hash).toBe('#/n/default/chat/t1')
    expect(document.getElementById('app-left-rail')?.dataset.rail).toBe('drawer-closed')
  })
})
