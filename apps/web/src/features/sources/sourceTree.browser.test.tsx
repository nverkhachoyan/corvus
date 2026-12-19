import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { useLayoutStore } from '../../state/layout.ts'
import { createFakeApi, makeFile, makeSource } from '../../test/fakeApi.ts'

describe('Source tree in the rail', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  function install() {
    const api = createFakeApi({
      notebookFiles: [
        {
          ref: 'sysprog:README.md',
          sourceId: 'sysprog',
          sourceKind: 'git',
          path: 'README.md',
          title: null,
          detail: null,
        },
        {
          ref: 'sysprog:ch6/load_buf.c',
          sourceId: 'sysprog',
          sourceKind: 'git',
          path: 'ch6/load_buf.c',
          title: null,
          detail: null,
        },
        {
          ref: 'notes:buffers.md',
          sourceId: 'notes',
          sourceKind: 'folder',
          path: 'buffers.md',
          title: null,
          detail: null,
        },
      ],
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

  it('tells source kinds apart, marks changes and opens files in the rail', async () => {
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
    await expect.element(screen.getByRole('region', { name: 'Open file' })).toBeVisible()
    // The file shows in the rail, in place of the tree
    expect(document.getElementById('app-left-rail')?.dataset.mode).toBe('file')
    await screen.getByRole('button', { name: 'Back to sources' }).click()
    await expect.element(file).toBeVisible()

    // Expanded folders are remembered per notebook in this browser.
    expect(JSON.parse(localStorage.getItem('corvus.sourceTree.default') ?? '[]')).toEqual([
      'sysprog:',
      'sysprog:ch6',
    ])
  })

  it('on a phone, a file opens in the drawer and closing the drawer closes it', async () => {
    await page.viewport(390, 844)
    install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Open navigation' }).click()
    await screen.getByRole('button', { name: /Git repository: sysprog/ }).click()
    await screen.getByRole('button', { name: /^ch6/ }).click()
    await screen.getByRole('button', { name: /load_buf\.c/ }).click()

    const openFile = screen.getByRole('region', { name: 'Open file' })
    await expect.element(openFile).toBeVisible()
    const rail = document.getElementById('app-left-rail')
    expect(rail?.dataset.rail).toBe('drawer-open')
    expect(rail?.dataset.mode).toBe('file')

    // Back shows the tree in the same drawer
    await screen.getByRole('button', { name: 'Back to sources' }).click()
    await expect.element(openFile).not.toBeInTheDocument()
    expect(rail?.dataset.rail).toBe('drawer-open')

    // Closing the drawer with a file open also closes the file
    await screen.getByRole('button', { name: /load_buf\.c/ }).click()
    await expect.element(openFile).toBeVisible()
    await screen
      .getByRole('complementary', { name: 'Navigation' })
      .getByRole('button', { name: 'Close navigation' })
      .click()
    expect(rail?.dataset.rail).toBe('drawer-closed')
    expect(rail?.dataset.mode).toBe('tree')
  })

  it('filters to matching files, and Escape brings the tree back', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)

    const box = screen.getByRole('searchbox', { name: 'Filter files' })
    await box.fill('buf')
    const matches = screen.getByRole('list', { name: 'Matching files' })
    await expect.element(matches.getByRole('button', { name: /load_buf\.c/ })).toBeVisible()
    await expect.element(matches.getByRole('button', { name: /buffers\.md/ })).toBeVisible()
    expect(matches.getByRole('button', { name: /README/ }).query()).toBeNull()

    await box.fill('buf ch6')
    await expect
      .element(matches.getByRole('button', { name: /buffers\.md/ }))
      .not.toBeInTheDocument()
    await matches.getByRole('button', { name: /load_buf\.c/ }).click()
    await expect.element(screen.getByRole('region', { name: 'Open file' })).toBeVisible()
    await screen.getByRole('button', { name: 'Back to sources' }).click()

    await box.fill('nothing-here')
    await expect.element(screen.getByText('No files match.')).toBeVisible()
    await box.click()
    await userEvent.keyboard('{Escape}')
    await expect.element(box).toHaveValue('')
    await expect
      .element(screen.getByRole('button', { name: /Git repository: sysprog/ }))
      .toBeVisible()
  })

  it('reveals a file opened from elsewhere in the tree', async () => {
    await page.viewport(1440, 900)
    install()
    const screen = await render(<App />)
    await expect
      .element(screen.getByRole('button', { name: /Git repository: sysprog/ }))
      .toBeVisible()

    useLayoutStore.getState().openRef('sysprog:ch6/load_buf.c')
    await expect.element(screen.getByRole('region', { name: 'Open file' })).toBeVisible()
    await screen.getByRole('button', { name: 'Back to sources' }).click()

    await expect
      .element(screen.getByRole('button', { name: /Git repository: sysprog/ }))
      .toHaveAttribute('aria-expanded', 'true')
    await expect
      .element(screen.getByRole('button', { name: /^ch6/ }))
      .toHaveAttribute('aria-expanded', 'true')
    await expect
      .element(screen.getByRole('button', { name: /load_buf\.c/ }))
      .toHaveAttribute('aria-current', 'true')
  })
})
