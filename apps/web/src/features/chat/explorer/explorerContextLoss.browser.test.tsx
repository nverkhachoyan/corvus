import type { ExplorerDto } from '@corvus/shared'
import { KIT_VERSION } from '@corvus/shared/kit'
import { afterEach, describe, expect, it } from 'vitest'
import { page, server, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../../app/App.tsx'
import { createFakeApi, makeMessage, makeThread } from '../../../test/fakeApi.ts'

// A frame whose WebGL context is lost (Chromium keeps 16 across all frames and drops the oldest)
// is a blank canvas. Corvus puts it away with a note and reloads it on a tap (ADR-0015).

/** Draws with WebGL; on its first run it saves that, then loses its context. */
const LOSES_ONCE = `<canvas id="c" style="width:100%;height:120px"></canvas>
<script>
const gl = document.getElementById('c').getContext('webgl')
gl.clearColor(0.2, 0.4, 0.8, 1)
gl.clear(gl.COLOR_BUFFER_BIT)
corvus.ready()
if (!corvus.state) {
  corvus.saveState({ lostOnce: true })
  setTimeout(() => gl.getExtension('WEBGL_lose_context').loseContext(), 200)
}
</script>`

/** Holds a WebGL context and draws once. */
const HOLDS = `<canvas id="c" style="width:100%;height:24px"></canvas>
<script>
const gl = document.getElementById('c').getContext('webgl')
gl.clearColor(0.2, 0.4, 0.8, 1)
gl.clear(gl.COLOR_BUFFER_BIT)
corvus.ready()
</script>`

const explorerId = (i: number) => `2f2f2f2f-0000-4000-8000-${String(i).padStart(12, '0')}`

function install(htmls: readonly string[]): () => void {
  return createFakeApi({
    threads: [makeThread({ id: 't1' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 2,
          threadId: 't1',
          role: 'assistant',
          content: 'Here they are.',
          events: htmls.flatMap((html, i) => [
            {
              type: 'tool_call' as const,
              id: `c${i}`,
              name: 'render_explorer',
              input: { title: `Explorer ${i}`, caption: '', html },
            },
            {
              type: 'tool_result' as const,
              id: `c${i}`,
              output: `Rendered (id ${explorerId(i)}).`,
              isError: false,
            },
          ]),
        }),
      ],
    },
    explorers: htmls.map(
      (html, i) =>
        ({
          id: explorerId(i),
          threadId: 't1',
          title: `Explorer ${i}`,
          caption: '',
          html,
          cites: [],
          kitVersion: KIT_VERSION,
          replaces: null,
          state: null,
          report: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        }) satisfies ExplorerDto,
    ),
  }).install()
}

async function waitFor(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const pausedNotes = () => document.querySelectorAll<HTMLButtonElement>('.chat-explorer-paused')
const frames = () => document.querySelectorAll('iframe.chat-explorer-frame')

describe('A lost WebGL context', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('pauses the explorer with a note and reloads it, with its state, on a tap', async () => {
    await page.viewport(390, 844)
    restoreApi = install([LOSES_ONCE])
    window.location.hash = '#/chat/t1'
    await render(<App />)
    await waitFor(() => pausedNotes().length === 1)
    expect(pausedNotes()[0]?.textContent).toBe('Paused to save memory. Tap to reload')
    expect(frames()).toHaveLength(0)

    const note = pausedNotes()[0]
    if (!note) throw new Error('no note')
    await userEvent.click(note)
    await waitFor(() => frames().length === 1)
    // The reloaded frame starts from the saved state, so it keeps its context this time.
    await sleep(800)
    expect(pausedNotes()).toHaveLength(0)
    expect(frames()).toHaveLength(1)
  })

  it.runIf(server.browser === 'chromium')(
    'pauses the explorer Chromium drops past 16 contexts',
    async () => {
      await page.viewport(1280, 1200)
      restoreApi = install(Array.from({ length: 17 }, () => HOLDS))
      window.location.hash = '#/chat/t1'
      await render(<App />)
      await waitFor(() => pausedNotes().length > 0, 20_000)
      expect(pausedNotes()).toHaveLength(1)
      expect(frames()).toHaveLength(16)
    },
  )
})
