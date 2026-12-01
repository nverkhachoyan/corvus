import type { ExplorerDto } from '@corvus/shared'
import { KIT_VERSION, MAX_FRAME_HEIGHT } from '@corvus/shared/kit'
import { afterEach, describe, expect, it } from 'vitest'
import { cdp, page, server, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  type FakeApi,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../../test/fakeApi.ts'

// An explorer is never a scroll container (ADR-0015): its frame is exactly as tall as its
// content and can't scroll, so a wheel or a swipe over it scrolls the chat. These run real input
// (Playwright's mouse wheel, and Chromium's touch scroll gesture) through the sandboxed frame.

const ID = '0d0d0d0d-0000-4000-8000-00000000000d'

/** A tall explorer: well past a phone screen, under the cap. */
const TALL = `<div class="panel" style="height:1400px">A long timeline</div>`

/**
 * A 3D scene with OrbitControls at its defaults, wheel zoom included. It saves the camera's
 * distance once it has drawn and again on any camera move.
 */
const ORBIT = `<div id="stage" style="height:300px"></div>
<div class="row" style="height:120px"><button>Reset</button><output class="readout">0</output></div>
<script type="module">
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
const stage = document.getElementById('stage')
const renderer = new THREE.WebGLRenderer()
renderer.setSize(stage.clientWidth, 300)
stage.append(renderer.domElement)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(45, stage.clientWidth / 300, 0.1, 100)
camera.position.set(3, 3, 3)
const controls = new OrbitControls(camera, renderer.domElement)
const save = () => corvus.saveState({ distance: Math.round(camera.position.length() * 100) })
controls.addEventListener('change', save)
scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshNormalMaterial()))
renderer.render(scene, camera)
save()
corvus.ready()
</script>`

/** A full-width canvas nobody drags. */
const CANVAS = `<canvas id="c" style="width:100%;height:420px"></canvas>
<script>
const c = document.getElementById('c')
c.width = c.clientWidth
c.height = 420
c.getContext('2d').fillRect(10, 10, 100, 100)
corvus.ready()
</script>`

const paragraphs = (from: number) =>
  Array.from({ length: 30 }, (_, i) => `Paragraph ${from + i} of the answer.`).join('\n\n')

function setup(html: string, kitVersion = KIT_VERSION): FakeApi {
  const before = `${paragraphs(1)}\n\n`
  return createFakeApi({
    threads: [makeThread({ id: 't1' })],
    messagesByThread: {
      t1: [
        makeMessage({
          id: 2,
          threadId: 't1',
          role: 'assistant',
          content: `${before}${paragraphs(31)}`,
          events: [
            {
              type: 'tool_call',
              id: 'c1',
              name: 'render_explorer',
              input: { title: 'Explorer', caption: 'Try it.', html },
              at: before.length,
            },
            {
              type: 'tool_result',
              id: 'c1',
              output: `Rendered "Explorer" (id ${ID}).`,
              isError: false,
            },
          ],
        }),
      ],
    },
    explorers: [
      {
        id: ID,
        threadId: 't1',
        title: 'Explorer',
        caption: 'Try it.',
        html,
        cites: [],
        kitVersion,
        replaces: null,
        state: null,
        report: null,
        createdAt: '2026-11-30T10:00:00.000Z',
      } satisfies ExplorerDto,
    ],
  })
}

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

function explorerFrame(): HTMLIFrameElement {
  const el = document.querySelector<HTMLIFrameElement>('iframe.chat-explorer-frame')
  if (!el) throw new Error('no explorer frame')
  return el
}

/**
 * Mounts the chat, brings the explorer (mid-answer, so lazily mounted) to the middle of the
 * screen, and waits until it has drawn and taken its content's height.
 */
async function mountExplorer(expectedHeight: (h: number) => boolean) {
  window.location.hash = '#/chat/t1'
  await render(<App />)
  await waitFor(() => document.querySelector('.chat-explorer') !== null)
  // Let the stick-to-bottom jump settle first.
  await sleep(300)
  document.querySelector('.chat-explorer')?.scrollIntoView({ block: 'center' })
  await waitFor(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe.chat-explorer-frame')
    return frame !== null && expectedHeight(frame.getBoundingClientRect().height)
  })
  await sleep(300)
  explorerFrame().scrollIntoView({ block: 'center' })
  await sleep(300)
}

/** A point in the explorer frame, in this document's CSS pixels. */
function framePoint(offsetY: number): { x: number; y: number } {
  const rect = explorerFrame().getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + offsetY }
}

/**
 * A touch swipe up (scrolling the content down) at a point in this document, as raw touch
 * events (Input.synthesizeScrollGesture doesn't scroll here). CDP takes the top-level page's
 * coordinates, and the tests run in a frame of Vitest's page.
 */
async function touchSwipe(point: { x: number; y: number }, distance: number) {
  let x = point.x
  let y = point.y
  let scale = 1
  const host = window.frameElement
  if (host) {
    const rect = host.getBoundingClientRect()
    scale = rect.width / window.innerWidth
    x = rect.left + x * scale
    y = rect.top + y * scale
  }
  const session = cdp()
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const at = (dy: number) => [{ x: Math.round(x), y: Math.round(y + dy), id: 1 }]
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    const dy = -(distance * scale * i) / steps
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dy) })
    await sleep(16)
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
}

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 900 },
] as const

describe('An explorer never scrolls inside the chat', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  for (const viewport of VIEWPORTS) {
    describe(`at ${viewport.width}px`, () => {
      it('takes its whole content height and passes the wheel to the chat', async () => {
        await page.viewport(viewport.width, viewport.height)
        restoreApi = setup(TALL).install()
        await mountExplorer((h) => h > 1400)
        const frame = explorerFrame()
        expect(Math.round(frame.getBoundingClientRect().height)).toBe(1424)

        const scroller = chatScroller()
        const before = scroller.scrollTop
        await userEvent.wheel(page.elementLocator(frame), { delta: { y: 300 } })
        await waitFor(() => scroller.scrollTop >= before + 200, 3000)
      })

      it('passes the wheel over an OrbitControls scene to the chat, without zooming', async () => {
        await page.viewport(viewport.width, viewport.height)
        const api = setup(ORBIT)
        restoreApi = api.install()
        await mountExplorer((h) => h > 400 && h < 500)

        const drawn = { distance: 520 } // |(3, 3, 3)| × 100
        await waitFor(() => JSON.stringify(api.explorers.get(ID)?.state) === JSON.stringify(drawn))

        const scroller = chatScroller()
        const before = scroller.scrollTop
        // The frame's middle is on the canvas (12px padding, then 300px of canvas).
        await userEvent.wheel(page.elementLocator(explorerFrame()), { delta: { y: 300 } })
        await waitFor(() => scroller.scrollTop >= before + 200, 3000)
        await sleep(800)
        expect(api.explorers.get(ID)?.state).toEqual(drawn)
      })

      it('lets a swipe over the canvas and the controls scroll the chat', async () => {
        if (server.browser !== 'chromium') return
        await page.viewport(viewport.width, viewport.height)
        restoreApi = setup(CANVAS).install()
        await mountExplorer((h) => h > 400 && h < 500)

        const scroller = chatScroller()
        const before = scroller.scrollTop
        await touchSwipe(framePoint(12 + 200), 300)
        await waitFor(() => scroller.scrollTop >= before + 150, 3000)
      })

      it('lets a swipe over an OrbitControls scene’s controls scroll the chat, not its canvas', async () => {
        if (server.browser !== 'chromium') return
        await page.viewport(viewport.width, viewport.height)
        restoreApi = setup(ORBIT).install()
        await mountExplorer((h) => h > 400 && h < 500)

        // OrbitControls makes its canvas touch-action: none: a drag there orbits.
        const scroller = chatScroller()
        const start = scroller.scrollTop
        await touchSwipe(framePoint(12 + 150), 300)
        await sleep(300)
        expect(Math.abs(scroller.scrollTop - start)).toBeLessThan(5)

        await touchSwipe(framePoint(12 + 300 + 60), 300)
        await waitFor(() => scroller.scrollTop >= start + 150, 3000)
      })
    })
  }

  it('passes the wheel on even when content overflows what the frame measures', async () => {
    await page.viewport(390, 844)
    // Positioned against the frame's viewport, so it is outside the body's overflow.
    const html = `<div style="height:200px">Stage</div>
<div style="position:absolute;left:0;top:0;width:10px;height:900px"></div>`
    restoreApi = setup(html).install()
    await mountExplorer((h) => h > 200 && h < 300)

    const scroller = chatScroller()
    const before = scroller.scrollTop
    await userEvent.wheel(page.elementLocator(explorerFrame()), { delta: { y: 300 } })
    await waitFor(() => scroller.scrollTop >= before + 200, 3000)
  })

  it('keeps a kit v1 canvas as it was: a swipe over it stays in the frame', async () => {
    if (server.browser !== 'chromium') return
    await page.viewport(390, 844)
    restoreApi = setup(CANVAS, 'v1').install()
    await mountExplorer((h) => h > 400 && h < 500)

    const scroller = chatScroller()
    const start = scroller.scrollTop
    await touchSwipe(framePoint(12 + 200), 300)
    await sleep(300)
    expect(Math.abs(scroller.scrollTop - start)).toBeLessThan(5)
  })

  it('keeps a live turn at the bottom while its explorer grows to its content', async () => {
    await page.viewport(390, 844)
    const sse = createSseStream()
    restoreApi = createFakeApi({
      threads: [makeThread({ id: 't1' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => sseResponse(sse.stream),
    }).install()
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
    const intro = paragraphs(1)
    sse.send({ type: 'event', event: { type: 'text', text: intro } })
    sse.send({
      type: 'event',
      event: {
        type: 'tool_call',
        id: 'toolu_live',
        name: 'render_explorer',
        input: { title: 'Explorer', caption: 'Try it.', html: TALL },
        at: intro.length,
      },
    })

    await waitFor(() => {
      const frame = document.querySelector('iframe.chat-explorer-frame')
      return frame !== null && frame.getBoundingClientRect().height > 1400
    })
    await sleep(1200)
    const scroller = chatScroller()
    expect(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight).toBeLessThan(2)
    sse.close()
  })

  it('cuts an explorer off at the cap and says why', async () => {
    await page.viewport(390, 844)
    restoreApi = setup('<div style="height:2600px">Too tall</div>').install()
    await mountExplorer((h) => h >= MAX_FRAME_HEIGHT)
    expect(Math.round(explorerFrame().getBoundingClientRect().height)).toBe(MAX_FRAME_HEIGHT)
    await waitFor(
      () =>
        document
          .querySelector('.chat-explorer-note--error')
          ?.textContent?.includes('2624px tall and Corvus shows at most 2000px') === true,
    )
  })
})
