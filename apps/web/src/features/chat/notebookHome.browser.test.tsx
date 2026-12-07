import type { NotebookHomeDto } from '@corvus/shared/notebooks'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  makeNotebook,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

const HOME: NotebookHomeDto = {
  rows: [
    {
      kind: 'continue',
      label: 'Continue: Ch. 6 §9 The statx() System Call',
      detail: 'System Programming · 4 of 12 sections opened',
      bookId: 'sp',
      chapter: 'ch06',
      section: 'the-statx-system-call',
      block: 'b1a2b3c',
      progress: 0.33,
    },
    {
      kind: 'tagged',
      label: '3 passages tagged #confused',
      detail: 'System Programming',
      tag: 'confused',
      count: 3,
      bookId: 'sp',
    },
    {
      kind: 'repo',
      label: 'sysprog: 2 uncommitted · 3 commits this week',
      detail: 'Last commit: Add ls',
      sourceId: 'sysprog',
      uncommitted: 2,
      commitsThisWeek: 3,
    },
    {
      kind: 'review',
      label: 'Quiz "Ch. 6 (v2)" · last taken 4d ago',
      detail: null,
      artifactId: 'q1',
      reason: 'due',
    },
  ],
  suggestions: ['Quiz me on §9 The statx() System Call', 'Explain my #confused passages'],
}

const OVERVIEW =
  'Your notebook pairs **System Programming in Linux** with your **sysprog** exercises. ' +
  'It covers **file I/O**, **inodes** and the **statx()** call, and your repo works through ' +
  'the same chapters in C. Recent commits add an ls clone. '.repeat(2)

function install(overrides: Parameters<typeof createFakeApi>[0] = {}) {
  return createFakeApi({
    notebooks: [makeNotebook({ name: 'Systems programming', sources: 2 })],
    overview: {
      text: OVERVIEW,
      writing: false,
      stale: false,
      available: true,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    home: HOME,
    ...overrides,
  })
}

describe('Notebook home', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('shows the title, metadata, overview, pick-up rows and state-driven chips', async () => {
    await page.viewport(1440, 900)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'Systems programming' }))
      .toBeVisible()
    await expect.element(screen.getByText(/^1 source · Created Nov 20, 2026$/)).toBeVisible()
    await expect.element(screen.getByText('inodes', { exact: true })).toBeVisible()

    const rows = screen.getByRole('list', { name: 'Pick up where you left off' })
    const reading = rows.getByRole('link', { name: /Continue: Ch\. 6 §9/ })
    await expect
      .element(reading)
      .toHaveAttribute('href', '#/n/default/read/sp/ch06/the-statx-system-call/b1a2b3c')
    await expect
      .element(rows.getByRole('link', { name: /Quiz "Ch\. 6 \(v2\)"/ }))
      .toHaveAttribute('href', '#/n/default/review/q1')
    await expect.element(rows.getByRole('button', { name: /3 passages tagged/ })).toBeVisible()

    const prompts = screen.getByRole('list', { name: 'Suggested prompts' })
    const chips = prompts
      .getByRole('button')
      .elements()
      .map((b) => b.textContent)
    expect(chips.slice(0, 2)).toEqual(HOME.suggestions)
    expect(chips).toHaveLength(4)
  })

  it('adds and removes a cover from the title menu', async () => {
    await page.viewport(1440, 900)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Systems programming actions' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Refresh overview' })).toBeVisible()
    await expect.element(page.getByRole('menuitem', { name: 'Default model…' })).toBeVisible()
    await expect.element(page.getByRole('menuitem', { name: 'Add cover…' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Add cover…' }).click()

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error('No file input')
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'cover.png', {
      type: 'image/png',
    })
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))

    await expect.poll(() => document.querySelector('.nb-cover img')).not.toBeNull()
    expect(api.calls.some((c) => c.method === 'POST' && c.pathname.endsWith('/cover'))).toBe(true)

    await screen.getByRole('button', { name: 'Systems programming actions' }).click()
    await page.getByRole('menuitem', { name: 'Remove cover' }).click()
    await expect.poll(() => document.querySelector('.nb-cover')).toBeNull()
  })

  it('shows a muted line while the first overview is written', async () => {
    await page.viewport(1440, 900)
    const api = install({
      overview: { text: null, writing: true, stale: false, available: true, createdAt: null },
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)
    await expect.element(screen.getByText('Writing an overview…')).toBeVisible()
  })

  it('keeps the header above a new thread, without rows, and never on a saved chat', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const api = install({
      threads: [makeThread({ id: 'old', title: 'Older chat' })],
      messagesByThread: { old: [] },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    const title = screen.getByRole('heading', { level: 1, name: 'Systems programming' })
    await expect.element(title).toBeVisible()
    await screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' }).fill('Hi')
    await screen.getByRole('button', { name: 'Send message' }).click()

    await expect.poll(() => window.location.hash).toMatch(/^#\/n\/default\/chat\/t/)
    await expect.element(title).toBeInTheDocument()
    expect(document.querySelector('.nb-rows')).toBeNull()
    expect(document.querySelector('[aria-label="Suggested prompts"]')).toBeNull()
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()

    window.location.hash = '#/n/default/chat/old'
    await expect.poll(() => document.querySelector('.nb-home')).toBeNull()
  })

  it('fits the title, a clamped overview and rows on a phone screen', async () => {
    await page.viewport(390, 844)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    const rows = screen.getByRole('list', { name: 'Pick up where you left off' })
    await expect.element(rows).toBeVisible()
    await expect.element(screen.getByText('inodes', { exact: true })).toBeInTheDocument()
    const text = document.querySelector<HTMLElement>('.nb-overview-text')
    if (!text) throw new Error('No overview')
    const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight)
    expect(text.clientHeight).toBeLessThanOrEqual(Math.ceil(lineHeight * 3) + 1)

    const more = screen.getByRole('button', { name: 'More' })
    await expect.element(more).toBeVisible()
    await more.click()
    await expect.element(screen.getByRole('button', { name: 'Less' })).toBeVisible()
    expect(text.clientHeight).toBeGreaterThan(Math.ceil(lineHeight * 3) + 1)

    for (const row of document.querySelectorAll<HTMLElement>('.nb-row')) {
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    }
    await screen.getByRole('button', { name: 'Less' }).click()
    const first = document.querySelector<HTMLElement>('.nb-row')
    expect(first?.getBoundingClientRect().bottom ?? 9999).toBeLessThanOrEqual(844)
  })
})
