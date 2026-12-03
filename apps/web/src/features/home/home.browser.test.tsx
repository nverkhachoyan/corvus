import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeNotebook } from '../../test/fakeApi.ts'

describe('Home', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('lists notebooks, creates one and opens it, and the rail leads back home', async () => {
    await page.viewport(390, 844)
    window.location.hash = '#/'
    const api = createFakeApi({
      notebooks: [makeNotebook({ sources: 3, chats: 26, artifacts: 2 })],
    })
    restoreApi = api.install()
    const screen = await render(<App />)

    await expect.element(screen.getByRole('heading', { name: 'Notebooks' })).toBeVisible()
    await expect.element(screen.getByRole('link', { name: /My notebook/ })).toBeVisible()
    await expect.element(screen.getByText('3 sources · 26 chats · 2 in the library')).toBeVisible()

    await screen.getByRole('button', { name: 'New notebook' }).click()
    await screen.getByLabelText('Name').fill('Operating systems')
    await screen.getByRole('button', { name: 'Create' }).click()

    await expect.poll(() => window.location.hash).toBe('#/n/operating-systems/chat')
    await expect
      .poll(() => api.calls.some((c) => c.pathname === '/api/notebooks/operating-systems/status'))
      .toBe(true)

    await screen.getByRole('button', { name: 'Open navigation' }).click()
    await screen.getByRole('link', { name: /All notebooks \(in Operating systems\)/ }).click()
    await expect.poll(() => window.location.hash).toBe('#/')
    await expect.element(screen.getByRole('link', { name: /Operating systems/ })).toBeVisible()
  })

  it('renames and deletes a notebook', async () => {
    await page.viewport(1440, 900)
    window.location.hash = '#/'
    const api = createFakeApi({
      notebooks: [makeNotebook(), makeNotebook({ id: 'os', name: 'OS' })],
    })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'OS actions' }).click()
    await screen.getByRole('menuitem', { name: 'Rename' }).click()
    const input = screen.getByRole('textbox', { name: 'Rename OS' })
    await input.fill('Operating systems')
    await input
      .element()
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await expect.element(screen.getByRole('link', { name: /Operating systems/ })).toBeVisible()
    expect(api.notebooks.find((n) => n.id === 'os')?.name).toBe('Operating systems')

    await screen.getByRole('button', { name: 'Operating systems actions' }).click()
    await screen.getByRole('menuitem', { name: 'Delete' }).click()
    await screen.getByRole('button', { name: 'Delete notebook' }).click()
    await expect.poll(() => api.notebooks.map((n) => n.id)).toEqual(['default'])
    await expect
      .element(screen.getByRole('link', { name: /Operating systems/ }))
      .not.toBeInTheDocument()
  })

  it('says so when a notebook link points at one that no longer exists', async () => {
    window.location.hash = '#/n/gone/chat'
    restoreApi = createFakeApi().install()
    const screen = await render(<App />)
    await expect.element(screen.getByText(/There's no notebook "gone"/)).toBeVisible()
    await screen.getByRole('link', { name: 'All notebooks' }).click()
    await expect.poll(() => window.location.hash).toBe('#/')
  })

  it('shows a cover thumbnail on a notebook that has one', async () => {
    await page.viewport(390, 844)
    window.location.hash = '#/'
    const api = createFakeApi({
      notebooks: [
        makeNotebook({ id: 'a', name: 'With cover', coverUrl: '/api/notebooks/a/cover?v=1' }),
        makeNotebook({ id: 'b', name: 'Plain' }),
      ],
    })
    restoreApi = api.install()
    const screen = await render(<App />)
    await expect.element(screen.getByRole('link', { name: /Plain/ })).toBeVisible()
    const thumbs = document.querySelectorAll<HTMLImageElement>('.home-thumb')
    expect(thumbs).toHaveLength(1)
    expect(thumbs[0]?.getAttribute('src')).toBe('/api/notebooks/a/cover?v=1')
  })
})
