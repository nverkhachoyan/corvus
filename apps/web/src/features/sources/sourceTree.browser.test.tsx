import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeFile, makeSource } from '../../test/fakeApi.ts'

describe('Source tree in the rail', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  function install() {
    const api = createFakeApi({
      sources: [
        makeSource({
          git: {
            branch: 'main',
            head: '40a0210abc',
            uncommitted: 1,
            changes: [{ path: 'ch6/load_buf.c', status: ' M' }],
          },
        }),
        makeSource({ id: 'notes', kind: 'folder', git: null, files: 3, rootPath: '/notes' }),
      ],
      directories: {
        'sysprog:': {
          ref: 'sysprog:',
          entries: [
            { name: 'ch6', path: 'ch6', kind: 'dir' },
            { name: 'README.md', path: 'README.md', kind: 'file', size: 10 },
          ],
        },
        'sysprog:ch6/': {
          ref: 'sysprog:ch6/',
          entries: [{ name: 'load_buf.c', path: 'ch6/load_buf.c', kind: 'file', size: 99 }],
        },
      },
      files: {
        'sysprog:ch6/load_buf.c': makeFile({
          ref: 'sysprog:ch6/load_buf.c',
          path: 'ch6/load_buf.c',
        }),
      },
    })
    restoreApi = api.install()
    return api
  }

  it('tells source kinds apart, marks changes and opens files in the panel', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)

    const repo = screen.getByRole('button', { name: /Git repository: sysprog/ })
    await expect.element(repo).toBeVisible()
    await expect.poll(() => repo.element().textContent).toMatch(/main 40a0210/)
    await expect.poll(() => repo.element().textContent).toMatch(/±1/)
    const folder = screen.getByRole('button', { name: /Folder: notes/ })
    await expect.poll(() => folder.element().textContent).toMatch(/3 files/)

    await repo.click()
    await expect.element(repo).toHaveAttribute('aria-expanded', 'true')
    const ch6 = screen.getByRole('button', { name: /^ch6/ })
    await expect.poll(() => ch6.element().textContent).toMatch(/contains changes/)
    await ch6.click()

    const file = screen.getByRole('button', { name: /load_buf\.c/ })
    await expect.poll(() => file.element().textContent).toMatch(/\(modified\)/)
    await file.click()
    await expect.element(screen.getByRole('tab', { name: /load_buf\.c/ })).toBeVisible()
    await expect.element(file).toHaveAttribute('aria-current', 'true')

    // Expanded folders are remembered per browser.
    expect(JSON.parse(localStorage.getItem('corvus.sourceTree') ?? '[]')).toEqual([
      'sysprog:',
      'sysprog:ch6',
    ])
  })

  it('on a phone, opening a file closes the rail drawer and shows the file', async () => {
    await page.viewport(390, 844)
    install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Open navigation' }).click()
    await screen.getByRole('button', { name: /Git repository: sysprog/ }).click()
    await screen.getByRole('button', { name: /^ch6/ }).click()
    await screen.getByRole('button', { name: /load_buf\.c/ }).click()

    await expect.element(screen.getByRole('tab', { name: /load_buf\.c/ })).toBeVisible()
    expect(document.getElementById('app-left-rail')?.dataset.rail).toBe('drawer-closed')
  })
})
