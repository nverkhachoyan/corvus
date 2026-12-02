import type { BookDto, ExplorerDto } from '@corvus/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  type FakeApi,
  makeFile,
  makeMessage,
  makeSource,
  makeThread,
} from '../../test/fakeApi.ts'

const ID = '0d0d0d0d-0000-4000-8000-00000000000d'
const CITE = 'sysprog-book:ch06/01-disks.md#bdddddd'

const DISKS = [
  '<a id="disks"></a>',
  '',
  '<!-- b:aaaaaa -->',
  '## Disks',
  '',
  '<!-- b:bbbbbb -->',
  'A platter has two surfaces.',
  '',
  '<!-- b:dddddd -->',
  'Tracks hold sectors.',
  '',
].join('\n')

const BOOK: BookDto = {
  id: 'sysprog-book',
  title: 'System Programming in Linux',
  author: 'Stewart N. Weiss',
  fromPdf: false,
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6: Filesystems',
      block: 'b111111',
      pages: '248',
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'baaaaaa',
          pages: '248',
          anchors: ['disks'],
        },
      ],
    },
  ],
}

// Counts its mounts in its saved state, and records the theme it was told about.
const EXPLORER: ExplorerDto = {
  id: ID,
  threadId: 't1',
  title: 'Seek time',
  caption: 'Drag the arm across the tracks.',
  html: `<output id="o"></output><script>
    const s = corvus.state ?? { mounts: 0 }
    document.getElementById('o').textContent = 'mounts ' + s.mounts
    const next = { mounts: s.mounts + 1 }
    corvus.saveState(next)
    corvus.onTheme((theme) => corvus.saveState({ ...next, theme }))
    corvus.ready()
  </script>`,
  cites: [CITE],
  kitVersion: 'v3',
  replaces: null,
  state: null,
  report: null,
  createdAt: '2026-12-01T10:00:00.000Z',
}

function install(): FakeApi {
  return createFakeApi({
    sources: [
      makeSource(),
      makeSource({
        id: 'sysprog-book',
        kind: 'book',
        git: null,
        files: 2,
        watching: false,
        book: { title: BOOK.title, chapters: [{ id: 'ch06', title: 'Chapter 6: Filesystems' }] },
      }),
    ],
    threads: [makeThread({ id: 't1', title: 'Disks' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 2,
          threadId: 't1',
          role: 'assistant',
          content: `Tracks hold sectors (\`sysprog-book:ch06/01-disks.md#L10\`).Try it.`,
          events: [
            {
              type: 'tool_call',
              id: 'c1',
              name: 'render_explorer',
              input: { title: 'Seek time', caption: EXPLORER.caption, html: '<p/>', cites: [CITE] },
              at: 51,
            },
            {
              type: 'tool_result',
              id: 'c1',
              output: `Rendered "Seek time" (id ${ID}).`,
              isError: false,
            },
          ],
        }),
      ],
    },
    books: { 'sysprog-book': BOOK },
    asides: { 'sysprog-book': [] },
    explorers: [EXPLORER],
    files: {
      'sysprog-book:ch06/00-front.md': makeFile({
        ref: 'sysprog-book:ch06/00-front.md',
        sourceId: 'sysprog-book',
        path: 'ch06/00-front.md',
        text: '<!-- b:111111 -->\n# Chapter 6: Filesystems\n',
      }),
      'sysprog-book:ch06/01-disks.md': makeFile({
        ref: 'sysprog-book:ch06/01-disks.md',
        sourceId: 'sysprog-book',
        path: 'ch06/01-disks.md',
        text: DISKS,
      }),
    },
  })
}

const FRAME = 'iframe.chat-explorer-frame[title="Seek time"]'

async function waitFor(check: () => boolean, ms = 8000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}

function savedState(api: FakeApi): Record<string, unknown> {
  const state = api.explorers.get(ID)?.state
  return typeof state === 'object' && state !== null ? { ...state } : {}
}

describe('Built explorers pinned to a book', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    delete document.documentElement.dataset.theme
  })

  it('pins from chat, runs in the Reader aside, and is listed, unpinned and deleted in the Library', async () => {
    await page.viewport(1440, 900)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    // The Library lists the saved explorer, not yet pinned.
    const library = screen.getByRole('complementary', { name: 'Library' })
    await expect.element(library.getByText('not pinned', { exact: false })).toBeVisible()

    // In chat it mounts once and saves its state.
    await waitFor(() => document.querySelector(FRAME) !== null)
    await waitFor(() => savedState(api).mounts === 1)

    // Pin to book: the cited block, the explorer's title.
    await screen.getByRole('button', { name: 'Pin to book' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Pin to book' })
    await expect.element(dialog.getByText('Under 01-disks.md ¶ bdddddd')).toBeVisible()
    await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Seek time')
    await dialog.getByRole('button', { name: 'Pin', exact: true }).click()
    await expect.element(dialog.getByText(/Pinned under ch06\/01-disks.md/)).toBeVisible()
    const post = api.calls.find((c) => c.method === 'POST' && c.pathname.endsWith('/asides'))
    expect(post?.body).toEqual({
      at: CITE,
      title: 'Seek time',
      body: EXPLORER.caption,
      explorerId: ID,
      sourceThreadId: 't1',
    })

    // In the Reader, its aside is open under the block, the explorer in its sandboxed frame,
    // started from the state the chat saved.
    await dialog.getByRole('button', { name: 'Open in Reader' }).click()
    await expect
      .element(screen.getByRole('button', { name: /Corvus Seek time/ }))
      .toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => document.querySelector(`.aside ${FRAME}`) !== null)
    expect(document.querySelector(`.aside ${FRAME}`)?.getAttribute('sandbox')).toBe('allow-scripts')
    await waitFor(() => savedState(api).mounts === 2)
    await expect.element(screen.getByRole('button', { name: 'Open the chat' })).toBeVisible()

    // It follows a theme switch.
    await new Promise((r) => setTimeout(r, 300))
    document.documentElement.dataset.theme = 'dark'
    await waitFor(() => savedState(api).theme === 'dark')

    // Back in chat, the Library opens it, unpins it and deletes it.
    window.location.hash = '#/n/default/chat/t1'
    await expect
      .element(library.getByText('pinned under 01-disks.md', { exact: false }))
      .toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Pinned under 01-disks.md' }))
      .toBeVisible()
    await library.getByRole('button', { name: /^Seek time/ }).click()
    const preview = screen.getByRole('dialog', { name: 'Seek time' })
    await waitFor(() => document.querySelector(`.explorer-dialog ${FRAME}`) !== null)
    await preview.getByRole('button', { name: 'Unpin' }).click()
    await waitFor(() =>
      api.calls.some((c) => c.method === 'DELETE' && c.pathname === '/api/asides/pin0'),
    )
    await expect.element(preview.getByRole('button', { name: 'Unpin' })).not.toBeInTheDocument()
    await preview.getByRole('button', { name: 'Delete' }).click()
    await screen.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect.element(screen.getByRole('dialog', { name: 'Seek time' })).not.toBeInTheDocument()
    await expect
      .element(library.getByRole('button', { name: /^Seek time/ }))
      .not.toBeInTheDocument()
    expect(api.explorers.has(ID)).toBe(false)
  })

  it('pins an answer that cites the book', async () => {
    await page.viewport(390, 844)
    const api = install()
    restoreApi = api.install()
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Pin answer to book' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Pin to book' })
    await expect.element(dialog.getByText('Under 01-disks.md:10')).toBeVisible()
    await expect
      .element(dialog.getByRole('textbox', { name: 'Title' }))
      .toHaveValue('Tracks hold sectors (sysprog-book:ch06/01-disks.md#L10).Try it.')
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Tracks')
    await dialog.getByRole('button', { name: 'Pin', exact: true }).click()
    await expect.element(dialog.getByText(/Pinned under ch06\/01-disks.md/)).toBeVisible()
    const post = api.calls.find((c) => c.method === 'POST' && c.pathname.endsWith('/asides'))
    expect(post?.body).toMatchObject({
      at: 'sysprog-book:ch06/01-disks.md#L10',
      title: 'Tracks',
      explorerId: null,
      sourceThreadId: 't1',
    })
  })
})
