import { splitAnswer } from '@corvus/client/explorer-frame'
import type { MessageDto } from '@corvus/shared/chat'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

// Every rendered answer card passes its text through splitAnswer, so its calls count renders.
vi.mock('@corvus/client/explorer-frame', { spy: true })

function storedChat(pairs: number): MessageDto[] {
  const messages: MessageDto[] = []
  for (let i = 0; i < pairs; i++) {
    messages.push(
      makeMessage({ id: 100 + 2 * i, threadId: 't1', role: 'user', content: `Question ${i}?` }),
      makeMessage({
        id: 101 + 2 * i,
        threadId: 't1',
        role: 'assistant',
        content: `## Answer ${i}\n\nStored answer number ${i}, with **bold** text and a list:\n\n- one\n- two`,
      }),
    )
  }
  return messages
}

describe('Chat rendering while streaming', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('re-renders only the live answer for each streamed delta', async () => {
    await page.viewport(1440, 900)
    const stored = storedChat(6)
    const storedTexts = new Set(stored.filter((m) => m.role === 'assistant').map((m) => m.content))
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Long chat' })],
      messagesByThread: { t1: stored },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect
      .element(screen.getByText('Stored answer number 5,', { exact: false }))
      .toBeVisible()

    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('And one more?')
    await screen.getByRole('button', { name: 'Send message' }).click()
    sse.send({
      type: 'user_message',
      message: makeMessage({ id: 200, threadId: 't1', role: 'user', content: 'And one more?' }),
    })
    sse.send({ type: 'event', event: { type: 'text', text: 'Delta 0.' } })
    await expect.element(screen.getByText('Delta 0.')).toBeVisible()

    const split = vi.mocked(splitAnswer)
    split.mockClear()
    let text = 'Delta 0.'
    for (let i = 1; i <= 10; i++) {
      text += ` Delta ${i}.`
      sse.send({ type: 'event', event: { type: 'text', text: ` Delta ${i}.` } })
      await expect.element(screen.getByText(text)).toBeVisible()
    }

    const renderedTexts = split.mock.calls.map(([answer]) => answer)
    expect(renderedTexts.length).toBeGreaterThan(0)
    expect(renderedTexts.filter((answer) => storedTexts.has(answer))).toEqual([])
    expect(renderedTexts.every((answer) => answer.startsWith('Delta 0.'))).toBe(true)

    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()
    await expect.element(screen.getByRole('button', { name: 'Send message' })).toBeVisible()
  })
})
