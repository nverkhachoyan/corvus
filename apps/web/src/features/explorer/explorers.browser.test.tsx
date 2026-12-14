import { HANG_KEY } from '@corvus/client/explorer-frame'
import type { ExplorerDto } from '@corvus/shared/explorers'
import { sleep, waitFor } from '@corvus/testing/web'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  type FakeApi,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

const ID_A = '0a0a0a0a-0000-4000-8000-00000000000a'
const ID_B = '0b0b0b0b-0000-4000-8000-00000000000b'
const ID_C = '0c0c0c0c-0000-4000-8000-00000000000c'

function makeExplorer(overrides: Partial<ExplorerDto>): ExplorerDto {
  return {
    id: ID_A,
    threadId: 't1',
    title: 'Seek time',
    caption: 'Drag the slider.',
    html: '<button>Go</button>',
    cites: [],
    kitVersion: 'v1',
    replaces: null,
    state: null,
    report: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  }
}

function reports(api: FakeApi) {
  return api.calls.filter((c) => c.pathname.endsWith('/explorer-reports'))
}

describe('Built explorers in chat', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
    window.sessionStorage.removeItem(HANG_KEY)
    delete document.documentElement.dataset.theme
  })

  // First in the file: the frozen set is read once, when the first stored explorer mounts.
  it("doesn't start an explorer that froze the page last time", async () => {
    await page.viewport(390, 844)
    window.sessionStorage.setItem(HANG_KEY, JSON.stringify([ID_A]))
    const api = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: 'Here.',
            events: [
              {
                type: 'tool_call',
                id: 'c1',
                name: 'render_explorer',
                input: { title: 'Seek time', caption: 'c', html: '<p>x</p>' },
                at: 5,
              },
              {
                type: 'tool_result',
                id: 'c1',
                output: `Rendered "Seek time" (id ${ID_A}).`,
                isError: false,
              },
            ],
          }),
        ],
      },
      explorers: [makeExplorer({})],
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    await expect.element(screen.getByText(/froze the page last time/)).toBeVisible()
    expect(document.querySelector('iframe.chat-explorer-frame')).toBeNull()
    await screen.getByRole('button', { name: 'Ask Corvus to fix it' }).click()
    await expect
      .element(screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' }))
      .toHaveValue(
        `The explorer "Seek time" (id ${ID_A}) froze the page in my browser. Please fix it (check its loops) and render it again.`,
      )
    await screen.getByRole('button', { name: 'Run it anyway' }).click()
    await expect.element(screen.getByTitle('Seek time')).toBeInTheDocument()
  })

  it('places a stored explorer at its offset, with its cites, state and a revised attempt collapsed', async () => {
    await page.viewport(390, 844)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: 'Before the explorer.After the explorer.',
            events: [
              {
                type: 'tool_call',
                id: 'c1',
                name: 'render_explorer',
                input: { title: 'First try', caption: 'c', html: '<p/>' },
                at: 20,
              },
              {
                type: 'tool_result',
                id: 'c1',
                output: `Explorer "First try" (id ${ID_A}) rendered with errors`,
                isError: true,
              },
              {
                type: 'tool_call',
                id: 'c2',
                name: 'render_explorer',
                input: { title: 'Seek time', caption: 'Drag it.', html: '<p/>', replaces: ID_A },
                at: 20,
              },
              {
                type: 'tool_result',
                id: 'c2',
                output: `Rendered "Seek time" (id ${ID_B}).`,
                isError: false,
              },
            ],
          }),
        ],
      },
      explorers: [
        makeExplorer({
          id: ID_B,
          cites: ['sysprog:notes/disks.md#L3-4'],
          state: { size: 64 },
          html: `<output id="o"></output><script>
            document.getElementById('o').textContent = 'size ' + corvus.state.size
            corvus.saveState({ size: corvus.state.size * 2 })
            corvus.ready()
          </script>`,
        }),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    await expect.element(screen.getByText('“First try” was revised below.')).toBeVisible()
    const frame = screen.getByTitle('Seek time')
    await expect.element(frame).toBeInTheDocument()

    // Text before, then the explorer, then text after.
    const card = document.querySelector('.message-row--assistant .message-card')
    const order = [...(card?.querySelectorAll('p, figure') ?? [])]
      .map((el) => (el.tagName === 'FIGURE' ? '[explorer]' : el.textContent))
      .filter(
        (t) => t === '[explorer]' || t === 'Before the explorer.' || t === 'After the explorer.',
      )
    expect(order).toEqual(['Before the explorer.', '[explorer]', 'After the explorer.'])
    expect(document.querySelectorAll('.chat-explorer-cites > *')).toHaveLength(1)

    // The frame read the saved state and saved a new one.
    await waitFor(() => JSON.stringify(api.explorers.get(ID_B)?.state) === '{"size":128}')
    // Stored explorers don't report to a turn.
    expect(reports(api)).toHaveLength(0)
  })

  it('asks about a stored explorer with an explorer chip, saving its controls first', async () => {
    await page.viewport(390, 844)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: 'Here.',
            events: [
              {
                type: 'tool_call',
                id: 'c1',
                name: 'render_explorer',
                input: { title: 'Seek time', caption: 'c', html: '<p/>' },
                at: 5,
              },
              {
                type: 'tool_result',
                id: 'c1',
                output: `Rendered "Seek time" (id ${ID_B}).`,
                isError: false,
              },
            ],
          }),
        ],
      },
      explorers: [
        makeExplorer({
          id: ID_B,
          html: `<p>x</p><script>corvus.saveState({ rpm: 7200 }); corvus.ready()</script>`,
        }),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    await expect.element(screen.getByTitle('Seek time')).toBeInTheDocument()
    await sleep(100)
    await screen.getByRole('button', { name: 'Ask about this' }).click()
    await waitFor(() => JSON.stringify(api.explorers.get(ID_B)?.state) === '{"rpm":7200}')
    await expect.element(screen.getByRole('button', { name: 'Remove Seek time' })).toBeVisible()

    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Why is the wait so long?')
    await screen.getByRole('button', { name: 'Send message' }).click()
    await expect.poll(() => api.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    const body = turn?.body
    const text = body && typeof body === 'object' && 'text' in body ? String(body.text) : ''
    expect(text).toBe(`About explorer \`${ID_B}\` (Seek time):\n\nWhy is the wait so long?`)
  })

  it('reports a live explorer’s errors, with lines in the agent’s HTML, to the running turn', async () => {
    await page.viewport(390, 844)
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    await screen
      .getByRole('textbox', { name: 'Ask Corvus about your study sources' })
      .fill('show me')
    await screen.getByRole('button', { name: 'Send message' }).click()

    sse.send({
      type: 'user_message',
      message: makeMessage({ id: 1, threadId: 't1', role: 'user', content: 'show me' }),
    })
    sse.send({ type: 'event', event: { type: 'text', text: 'Here it is.' } })
    sse.send({
      type: 'event',
      event: {
        type: 'tool_call',
        id: 'toolu_live',
        name: 'render_explorer',
        input: {
          title: 'Broken',
          caption: 'c',
          html: '<p>line one</p>\n<script>\nnotAFunction()\n</script>',
        },
        at: 11,
      },
    })

    await waitFor(() => reports(api).length > 0)
    expect(reports(api)[0]?.body).toEqual({
      toolCallId: 'toolu_live',
      status: 'errors',
      errors: [
        expect.objectContaining({
          kind: 'error',
          line: 3,
          message: expect.stringContaining('notAFunction'),
        }),
      ],
    })
    sse.close()
  })

  it('puts corvus.ask text in the composer and follows a theme switch', async () => {
    await page.viewport(390, 844)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: 'Here.',
            events: [
              {
                type: 'tool_call',
                id: 'c1',
                name: 'render_explorer',
                input: { title: 'Seek time', caption: 'c', html: '<p/>' },
                at: 5,
              },
              {
                type: 'tool_result',
                id: 'c1',
                output: `Rendered "Seek time" (id ${ID_C}).`,
                isError: false,
              },
            ],
          }),
        ],
      },
      explorers: [
        makeExplorer({
          id: ID_C,
          html: `<p>x</p><script>
            corvus.ask('Why does the arm move?')
            corvus.onTheme((theme) => corvus.saveState({ theme, ink: corvus.color('--ink') }))
            corvus.ready()
          </script>`,
        }),
      ],
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)

    await expect
      .element(screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' }))
      .toHaveValue('Why does the arm move?')

    await expect.element(screen.getByTitle('Seek time')).toBeInTheDocument()
    await sleep(300)
    document.documentElement.dataset.theme = 'dark'
    await waitFor(() => {
      const state = api.explorers.get(ID_C)?.state
      return (
        typeof state === 'object' && state !== null && 'theme' in state && state.theme === 'dark'
      )
    })
    expect(api.explorers.get(ID_C)?.state).toEqual({ theme: 'dark', ink: '#e4e6ea' })
  })
})
