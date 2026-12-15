import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { createFakeApi, makeFile, makeMessage, makeThread } from '../test/fakeApi.ts'
import { App } from './App.tsx'

describe('Shell layout, shortcuts and Esc', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('toggles the rail with Cmd/Ctrl+B (remembered across remount) and panel with Cmd/Ctrl+\\', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ threads: [makeThread()] })
    restoreApi = api.install()

    const screen = await render(<App />)
    // Route components load on demand: wait for the shell before reading the rail.
    await expect.element(screen.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
    const rail = document.getElementById('app-left-rail')
    expect(rail).not.toBeNull()
    expect(rail?.dataset.rail).toBe('open')
    const nav = screen.getByRole('complementary', { name: 'Navigation' })
    await expect.element(nav.getByRole('heading', { name: 'Sources' })).toBeVisible()
    await expect.element(nav.getByRole('button', { name: 'Add source' })).toBeVisible()
    expect(nav.getByText('Chats').query()).toBeNull()
    expect(nav.getByRole('button', { name: 'New chat' }).query()).toBeNull()

    // Hide rail with Ctrl+B
    await userEvent.keyboard('{Control>}b{/Control}')
    await expect.element(screen.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
    expect(rail?.dataset.rail).toBe('collapsed')
    expect(localStorage.getItem('corvus.rail')).toBe('collapsed')

    // Remount and confirm collapsed state persists
    await screen.unmount()
    const remounted = await render(<App />)
    await expect.element(remounted.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
    expect(document.getElementById('app-left-rail')?.dataset.rail).toBe('collapsed')

    // Show rail again with Ctrl+B
    await userEvent.keyboard('{Control>}b{/Control}')
    await expect.element(remounted.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
    expect(localStorage.getItem('corvus.rail')).toBe('open')

    // Toggle panel with Ctrl+\
    const panelToggle = remounted.getByRole('button', { name: 'Library panel' })
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Control>}\\{/Control}')
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.keyboard('{Control>}\\{/Control}')
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')
  })

  it('uses a panel drawer at 1000px, closed by default, dismissed by backdrop or Esc with focus restored', async () => {
    await page.viewport(1000, 800)
    const api = createFakeApi({ threads: [makeThread()] })
    restoreApi = api.install()

    const screen = await render(<App />)
    const panelToggle = screen.getByRole('button', { name: 'Library panel' })

    // Closed by default at 1000px
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')
    expect(document.querySelector('.panel-backdrop')).toBeNull()

    // Open drawer, dismiss by clicking the backdrop (left side outside the drawer), focus returns to toggle
    await panelToggle.click()
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')
    const backdropEl = document.querySelector<HTMLButtonElement>('.panel-backdrop')
    expect(backdropEl).not.toBeNull()
    if (backdropEl) {
      await page.elementLocator(backdropEl).click({ position: { x: 20, y: 200 } })
    }
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')
    await expect.element(panelToggle).toHaveFocus()

    // Open drawer again, dismiss with Esc, focus returns to toggle
    await panelToggle.click()
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Escape}')
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')
    await expect.element(panelToggle).toHaveFocus()
  })

  it('uses a rail drawer at 390px, dismissed by Esc, backdrop, and view change', async () => {
    await page.viewport(390, 844)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Chapter 6 review' })],
      messagesByThread: { t1: [makeMessage({ threadId: 't1' })] },
    })
    restoreApi = api.install()

    const screen = await render(<App />)
    const menuBtn = screen.getByRole('button', { name: 'Open navigation' })
    await expect.element(menuBtn).toBeVisible()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'false')

    // Open and close with Esc
    await menuBtn.click()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'true')
    const drawer = screen.getByRole('complementary', { name: 'Navigation' })
    const sourcesHeading = drawer.getByRole('heading', { name: 'Sources' })
    await expect.element(sourcesHeading).toBeVisible()
    await sourcesHeading.click()
    expect(drawer.getByRole('button', { name: /^Chapter 6 review/ }).query()).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'false')
    await expect.element(menuBtn).toHaveFocus()

    // Open and close with backdrop (right side outside the rail drawer)
    await menuBtn.click()
    const backdropEl = document.querySelector<HTMLButtonElement>('.rail-backdrop')
    expect(backdropEl).not.toBeNull()
    if (backdropEl) {
      await page.elementLocator(backdropEl).click({ position: { x: 360, y: 200 } })
    }
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'false')
    await expect.element(menuBtn).toHaveFocus()

    // Open and go to the Sources page: view change closes the rail drawer
    await menuBtn.click()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'true')
    await screen.getByRole('button', { name: 'Manage sources' }).click()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'false')
    expect(window.location.hash).toBe('#/n/default/sources')

    // Chats are a bottom sheet from the top bar
    await screen.getByRole('button', { name: 'Switch chat' }).click()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Chapter 6 review/ })
      .click()
    expect(window.location.hash).toBe('#/n/default/chat/t1')
  })

  it('respects Esc order: dialog first, then panel drawer or rail drawer, then open file', async () => {
    const file = makeFile()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'With ref' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'See `sysprog:src/io.c#L3-5` for details.',
          }),
        ],
      },
      files: { 'sysprog:src/io.c': file },
    })
    restoreApi = api.install()

    // 1. Desktop (1440px): open file, open shortcuts dialog -> Esc closes dialog, next Esc closes file
    await page.viewport(1440, 900)
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    const refChip = screen.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' })
    const openFile = screen.getByRole('region', { name: 'Open file' })
    await refChip.click()
    await expect.element(openFile).toBeVisible()

    // Open shortcuts dialog with ?
    await userEvent.keyboard('?')
    await expect.element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()

    // First Esc closes only the dialog; the file stays open in the rail
    await userEvent.keyboard('{Escape}')
    await expect
      .element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }))
      .not.toBeInTheDocument()
    await expect.element(openFile).toBeVisible()

    // Second Esc closes the open file
    await userEvent.keyboard('{Escape}')
    await expect.element(openFile).not.toBeInTheDocument()

    // 2. 1000px (panel drawer): open the Library drawer, open palette -> Esc closes palette, next Esc closes panel drawer
    await page.viewport(1000, 800)
    const panelToggle = screen.getByRole('button', { name: 'Library panel' })
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')

    await panelToggle.click()
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')
    // Start from inside the drawer, so focus doesn't return to the toggle and open its tooltip.
    await screen.getByRole('tab', { name: /Library/ }).click()

    await userEvent.keyboard('{Control>}k{/Control}')
    await expect
      .element(screen.getByRole('dialog', { name: 'Quick switcher and code search' }))
      .toBeVisible()

    // First Esc closes palette; panel drawer remains open
    await userEvent.keyboard('{Escape}')
    await expect
      .element(screen.getByRole('dialog', { name: 'Quick switcher and code search' }))
      .not.toBeInTheDocument()
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'true')

    // Second Esc closes panel drawer
    await userEvent.keyboard('{Escape}')
    await expect.element(panelToggle).toHaveAttribute('aria-pressed', 'false')

    // 3. 390px (rail drawer): open rail drawer, open palette -> Esc closes palette, next Esc closes rail drawer
    await page.viewport(390, 844)
    const menuBtn = screen.getByRole('button', { name: 'Open navigation' })
    await menuBtn.click()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'true')
    // Move the pointer off the top-left corner, where the opened rail's "All notebooks"
    // link sits under it and would otherwise open its tooltip and consume the next Esc.
    await screen.getByRole('heading', { name: 'Sources' }).click()

    await userEvent.keyboard('{Control>}k{/Control}')
    await expect
      .element(screen.getByRole('dialog', { name: 'Quick switcher and code search' }))
      .toBeVisible()

    await userEvent.keyboard('{Escape}')
    await expect
      .element(screen.getByRole('dialog', { name: 'Quick switcher and code search' }))
      .not.toBeInTheDocument()
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'true')

    await userEvent.keyboard('{Escape}')
    await expect.element(menuBtn).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens a cited file in the rail, keeps it across chats, and goes back to the tree', async () => {
    await page.viewport(1440, 900)
    const file = makeFile()
    const api = createFakeApi({
      threads: [
        makeThread({ id: 't1', title: 'First chat' }),
        makeThread({ id: 't2', title: 'Second chat' }),
      ],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'Check `sysprog:src/io.c#L3-5`.',
          }),
        ],
        t2: [
          makeMessage({
            id: 2,
            threadId: 't2',
            role: 'assistant',
            content: 'Another chat message.',
          }),
        ],
      },
      files: { 'sysprog:src/io.c': file },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' }).click()

    const openFile = screen.getByRole('region', { name: 'Open file' })
    await expect.element(openFile).toBeVisible()
    await expect.element(screen.getByText('read_all')).toBeVisible()
    expect(document.getElementById('app-left-rail')?.dataset.mode).toBe('file')
    // The Library stays beside the chat; the file no longer takes its place.
    await expect.element(screen.getByRole('complementary', { name: 'Library' })).toBeVisible()

    // Switching chats keeps the file open in the rail
    window.location.hash = '#/chat/t2'
    await expect.element(screen.getByText('Another chat message.')).toBeVisible()
    await expect.element(openFile).toBeVisible()

    // Back returns the rail to the source tree
    await screen.getByRole('button', { name: 'Back to sources' }).click()
    await expect.element(openFile).not.toBeInTheDocument()
    await expect.element(screen.getByRole('heading', { name: 'Sources' })).toBeVisible()
    expect(document.getElementById('app-left-rail')?.dataset.mode).toBe('tree')
  })

  it('shows a cited file in a hidden rail, and closing the file hides the rail again', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.rail', 'collapsed')
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'With ref' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'See `sysprog:src/io.c#L3-5`.',
          }),
        ],
      },
      files: { 'sysprog:src/io.c': makeFile() },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    // The shell can mount after render resolves when this test is the first to load its chunks.
    await expect
      .poll(() => document.getElementById('app-left-rail')?.dataset.rail)
      .toBe('collapsed')
    const rail = document.getElementById('app-left-rail')

    await screen.getByRole('button', { name: 'Open sysprog:src/io.c#L3-5' }).click()
    await expect.element(screen.getByRole('region', { name: 'Open file' })).toBeVisible()
    expect(rail?.dataset.rail).toBe('open')

    await screen.getByRole('button', { name: 'Close file' }).click()
    await expect.element(screen.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
    expect(rail?.dataset.rail).toBe('collapsed')
    expect(localStorage.getItem('corvus.rail')).toBe('collapsed')
  })
})
