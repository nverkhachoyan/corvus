import type { ChatEvent } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

describe('Visible reasoning', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('streams thinking, then collapses it to Thought for Ns in place, with tool timings', async () => {
    await page.viewport(390, 844)
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Thinking chat' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Why statx?')
    await screen.getByRole('button', { name: 'Send message' }).click()
    const send = (event: ChatEvent) => sse.send({ type: 'event', event })
    sse.send({
      type: 'user_message',
      message: makeMessage({ id: 10, threadId: 't1', role: 'user', content: 'Why statx?' }),
    })

    // Live: a Thinking block streams its last lines.
    const long = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan.`).join('\n\n')
    send({ type: 'thinking', text: 'First I search the book.\n\n', at: 0 })
    send({ type: 'thinking', text: long, at: 0 })
    await expect.element(screen.getByText('Line 12 of the plan.')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Thinking' })).toBeVisible()
    expect(screen.getByText('Thinking…').query()).toBeNull()
    const body = document.querySelector('.thinking-body')
    expect(body?.getBoundingClientRect().height).toBeLessThan(120)

    // A tool call closes the segment.
    send({ type: 'thinking', text: '', at: 0, durationMs: 3200 })
    send({ type: 'tool_call', id: 'tc1', name: 'search', input: { query: 'statx' }, at: 0 })
    send({
      type: 'tool_result',
      id: 'tc1',
      output: 'sysprog:src/io.c#L4-9  [work]\n  …«statx»…',
      isError: false,
      durationMs: 1200,
    })
    await expect.element(screen.getByRole('button', { name: 'Thought for 3s' })).toBeVisible()
    expect(screen.getByText('Line 12 of the plan.').query()).toBeNull()
    await expect.element(screen.getByText('1.2s')).toBeVisible()

    send({ type: 'thinking', text: 'The mask says which fields came back.', at: 0 })
    send({ type: 'thinking', text: '', at: 0, durationMs: 14_200 })
    send({ type: 'text', text: 'Because stat has no field mask.' })
    await expect.element(screen.getByRole('button', { name: 'Thought for 14s' })).toBeVisible()

    const events: ChatEvent[] = [
      { type: 'thinking', text: `First I search the book.\n\n${long}`, at: 0, durationMs: 3200 },
      { type: 'tool_call', id: 'tc1', name: 'search', input: { query: 'statx' }, at: 0 },
      { type: 'tool_result', id: 'tc1', output: '1 hit', isError: false, durationMs: 1200 },
      {
        type: 'thinking',
        text: 'The mask says which fields came back.',
        at: 0,
        durationMs: 14_200,
      },
      { type: 'done', status: 'completed', durationMs: 18_300 },
    ]
    const stored = makeMessage({
      id: 11,
      threadId: 't1',
      role: 'assistant',
      content: 'Because stat has no field mask.',
      events,
    })
    api.messagesByThread.set('t1', [
      makeMessage({ id: 10, threadId: 't1', role: 'user', content: 'Why statx?' }),
      stored,
    ])
    send({ type: 'done', status: 'completed', durationMs: 18_300 })
    sse.send({ type: 'assistant_message', message: stored })
    sse.close()

    // Done: the tool summary has the turn's total; both segments sit before the text, in order.
    await expect.element(screen.getByRole('button', { name: 'Searched 1 · 18s' })).toBeVisible()
    const card = document.querySelector('.message-row--assistant')?.textContent ?? ''
    const first = card.indexOf('Thought for 3s')
    const second = card.indexOf('Thought for 14s')
    const answer = card.indexOf('Because stat has no field mask.')
    expect(first).toBeGreaterThan(-1)
    expect(first).toBeLessThan(second)
    expect(second).toBeLessThan(answer)

    // Expanding shows the full reasoning.
    await screen.getByRole('button', { name: 'Thought for 3s' }).click()
    await expect.element(screen.getByText('Line 1 of the plan.')).toBeVisible()
  })

  it('marks the running tool when a turn fails and names it in the Failed line', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Failing chat' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Read it')
    await userEvent.keyboard('{Enter}')
    sse.send({
      type: 'event',
      event: { type: 'tool_call', id: 'tc1', name: 'read', input: { ref: 'sysprog:src/io.c' } },
    })
    sse.send({ type: 'event', event: { type: 'done', status: 'failed', error: 'CLI crashed' } })
    sse.close()

    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent('Failed during Read io.c: CLI crashed')
    await screen.getByRole('button', { name: /Read 1/ }).click()
    await expect.element(screen.getByText('Failed', { exact: true })).toBeVisible()
  })

  it('hides and restores past thinking from Settings, keeping the answer', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Past thinking' })],
      messagesByThread: {
        t1: [
          makeMessage({ id: 1, threadId: 't1', role: 'user', content: 'Why?' }),
          makeMessage({
            id: 2,
            threadId: 't1',
            role: 'assistant',
            content: 'Because.',
            events: [{ type: 'thinking', text: 'Weigh it.', at: 0, durationMs: 3000 }],
          }),
        ],
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'
    const screen = await render(<App />)
    await expect.element(screen.getByRole('button', { name: 'Thought for 3s' })).toBeVisible()

    await screen.getByRole('button', { name: 'Settings' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    const toggle = dialog.getByRole('switch', { name: 'Show thinking' })
    await expect.element(toggle).toBeChecked()
    await toggle.click()
    await expect.element(toggle).not.toBeChecked()
    expect(api.calls.some((c) => c.method === 'PUT' && c.pathname === '/api/settings')).toBe(true)
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(screen.getByText('Because.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Thought for 3s' }).query()).toBeNull()

    await screen.getByRole('button', { name: 'Settings' }).click()
    await screen
      .getByRole('dialog', { name: 'Settings' })
      .getByRole('switch', { name: 'Show thinking' })
      .click()
    await userEvent.keyboard('{Escape}')
    await expect.element(screen.getByRole('button', { name: 'Thought for 3s' })).toBeVisible()
  })
})
