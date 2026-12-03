import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { createFakeApi, makeThread } from '../test/fakeApi.ts'
import { App } from './App.tsx'

describe('App smoke', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('renders the shell, threads and empty chat against the fake API', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Buffered I/O notes' })],
    })
    restoreApi = api.install()

    const screen = await render(<App />)

    // The empty chat opens with the notebook home (M20): its title, then the prompts.
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'My notebook' }))
      .toBeVisible()
    await expect.element(screen.getByText('Where am I?')).toBeVisible()
    // Chats sit behind the top bar's switcher (M18), not in the rail.
    await screen.getByRole('button', { name: 'New chat, switch chat' }).click()
    await expect.element(page.getByRole('button', { name: /^Buffered I\/O notes/ })).toBeVisible()
    expect(api.calls.some((c) => c.pathname === '/api/notebooks/default/status')).toBe(true)
    expect(api.calls.some((c) => c.pathname === '/api/notebooks/default/threads')).toBe(true)
    expect(api.calls.some((c) => c.pathname === '/api/notebooks/default/artifacts')).toBe(true)
  })
})
