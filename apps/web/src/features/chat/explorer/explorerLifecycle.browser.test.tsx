import type { ExplorerDto } from '@corvus/shared'
import { KIT_VERSION } from '@corvus/shared/kit'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../../app/App.tsx'
import { createFakeApi, makeMessage, makeThread } from '../../../test/fakeApi.ts'

// When an explorer's frame mounts and unmounts (ADR-0015): a stored explorer mounts within about
// one screen of the chat's visible area and unmounts beyond it.

const ID = '1e1e1e1e-0000-4000-8000-00000000001e'
const HTML = '<div class="panel" style="height:200px">Stage</div>'

const paragraphs = (count: number) =>
  Array.from({ length: count }, (_, i) => `Paragraph ${i + 1} of the answer.`).join('\n\n')
const BEFORE = `${paragraphs(80)}\n\n`

async function waitFor(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function chatScroller(): HTMLElement {
  const el = document.querySelector<HTMLElement>('.chat-scroll')
  if (!el) throw new Error('no chat scroller')
  return el
}

function figure(): HTMLElement {
  const el = document.querySelector<HTMLElement>('figure.chat-explorer')
  if (!el) throw new Error('no explorer')
  return el
}

const mounted = () => figure().querySelector('iframe.chat-explorer-frame') !== null

/** Scrolls the chat so the explorer's top is `screens` visible heights below its bottom edge. */
async function placeBelow(screens: number) {
  const scroller = chatScroller()
  const gap = figure().getBoundingClientRect().top - scroller.getBoundingClientRect().bottom
  scroller.scrollTop += gap - screens * scroller.clientHeight
  await sleep(400)
}

describe('Explorer lifecycle', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('keeps a stored explorer mounted within a screen of the chat, and unmounts it beyond', async () => {
    await page.viewport(390, 844)
    restoreApi = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: `${BEFORE}${paragraphs(80)}`,
            events: [
              {
                type: 'tool_call',
                id: 'c1',
                name: 'render_explorer',
                input: { title: 'Explorer', caption: '', html: HTML },
                at: BEFORE.length,
              },
              { type: 'tool_result', id: 'c1', output: `Rendered (id ${ID}).`, isError: false },
            ],
          }),
        ],
      },
      explorers: [
        {
          id: ID,
          threadId: 't1',
          title: 'Explorer',
          caption: '',
          html: HTML,
          cites: [],
          kitVersion: KIT_VERSION,
          replaces: null,
          state: null,
          report: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        } satisfies ExplorerDto,
      ],
    }).install()
    window.location.hash = '#/chat/t1'
    await render(<App />)
    await waitFor(() => document.querySelector('figure.chat-explorer') !== null)
    await sleep(300)

    // The chat opens at the bottom, many screens past the explorer.
    expect(chatScroller().scrollTop).toBeGreaterThan(0)
    expect(mounted()).toBe(false)

    await placeBelow(0.5)
    await waitFor(mounted)

    await placeBelow(2.5)
    await waitFor(() => !mounted())

    await placeBelow(0.8)
    await waitFor(mounted)
  })
})
