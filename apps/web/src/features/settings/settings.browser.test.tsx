import type { ProviderDto } from '@corvus/shared/providers'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi, makeNotebook, makeProvider } from '../../test/fakeApi.ts'

const GROK: ProviderDto = makeProvider({
  id: 'grok',
  label: 'Grok CLI',
  detail: 'grok 1.0',
  models: [
    { id: 'default', label: 'Default · Grok 4.7' },
    { id: 'grok-4.7', label: 'Grok 4.7' },
  ],
})

const grokChoice = { provider: 'grok', model: 'default', effort: 'default', fastMode: false }

describe('Default models and Settings (M19)', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    localStorage.clear()
    delete document.documentElement.dataset.theme
  })

  it('sets the global default and the theme from the home page gear', async () => {
    await page.viewport(390, 844)
    window.location.hash = '#/'
    const api = createFakeApi({ providers: [makeProvider(), GROK] })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Settings' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    await expect.element(dialog.getByRole('radio', { name: 'Claude Code' })).toBeChecked()
    await dialog.getByRole('radio', { name: 'Grok CLI' }).click()
    await expect.poll(() => api.globalDefault).toEqual(grokChoice)
    await expect.element(dialog.getByRole('radio', { name: 'Grok CLI' })).toBeChecked()

    await dialog.getByRole('radio', { name: 'Dark' }).click()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('notes a saved default that is not installed', async () => {
    window.location.hash = '#/'
    const api = createFakeApi({
      providers: [makeProvider(), { ...GROK, available: false }],
      globalDefault: grokChoice,
    })
    restoreApi = api.install()
    const screen = await render(<App />)
    await screen.getByRole('button', { name: 'Settings' }).click()
    await expect
      .element(
        screen.getByText("Grok CLI isn't installed · using Claude Code · Default (Opus 5.5)"),
      )
      .toBeVisible()
  })

  it("gives a notebook its own default from its row's menu, and clears it", async () => {
    await page.viewport(1440, 900)
    window.location.hash = '#/'
    const api = createFakeApi({
      notebooks: [makeNotebook({ id: 'kafka', name: 'Kafka' })],
      providers: [makeProvider(), GROK],
    })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Kafka actions' }).click()
    await screen.getByRole('menuitem', { name: 'Default model…' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Default model' })
    const inherit = dialog.getByRole('radio', {
      name: 'Use global default (Claude Code · Default (Opus 5.5))',
    })
    await expect.element(inherit).toBeChecked()

    await dialog.getByRole('radio', { name: 'Choose for this notebook' }).click()
    await dialog.getByRole('radio', { name: 'Grok CLI' }).click()
    await expect.poll(() => api.notebooks[0]?.defaultModel).toEqual(grokChoice)

    await inherit.click()
    await expect.poll(() => api.notebooks[0]?.defaultModel).toBeNull()
  })

  it('starts a new chat on the default; the chip changes only its chat until made the notebook default', async () => {
    await page.viewport(1440, 900)
    window.location.hash = '#/n/default/chat'
    const api = createFakeApi({ providers: [makeProvider(), GROK], globalDefault: grokChoice })
    restoreApi = api.install()
    const screen = await render(<App />)

    const chip = screen.getByRole('button', { name: /^Model:/ })
    await expect.element(chip).toHaveAccessibleName('Model: Grok 4.7 (Grok CLI)')
    await chip.click()
    await screen.getByRole('radio', { name: 'Claude Code' }).click()
    await expect.element(chip).toHaveAccessibleName('Model: Default (Opus 5.5) (Claude Code)')
    expect(api.globalDefault).toEqual(grokChoice)

    await screen.getByRole('button', { name: 'Make this the notebook default' }).click()
    await expect.poll(() => api.notebooks[0]?.defaultModel?.provider).toBe('claude-code')
    await expect
      .element(screen.getByText(/^Notebook default:/))
      .toHaveTextContent('Notebook default: Claude Code Default (Opus 5.5)')
    await expect
      .element(screen.getByRole('button', { name: 'This is the notebook default' }))
      .toBeDisabled()
  })

  it("moves this browser's old composer pick into the global default once", async () => {
    localStorage.setItem('corvus.prefs.provider', 'grok')
    localStorage.setItem('corvus.prefs.model', 'grok-4.7')
    window.location.hash = '#/'
    const api = createFakeApi({ providers: [makeProvider(), GROK] })
    restoreApi = api.install()
    await render(<App />)
    await expect.poll(() => api.globalDefault).toEqual({ ...grokChoice, model: 'grok-4.7' })
    await expect.poll(() => localStorage.getItem('corvus.prefs.provider')).toBeNull()
    expect(localStorage.getItem('corvus.prefs.model')).toBeNull()
  })
})
