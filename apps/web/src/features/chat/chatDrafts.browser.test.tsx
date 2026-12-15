import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { resetChatDraftsStore } from '../../state/chatDrafts.ts'
import {
  createFakeApi,
  createSseStream,
  jsonResponse,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

const COMPOSER = 'Ask Corvus about your study sources'

describe('Chat composer drafts', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('puts a question the server refused back in the box, with the reason', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    let posts = 0
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Superblocks' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => {
        posts += 1
        if (posts === 1) {
          return jsonResponse({ error: 'A turn is already in progress for thread: t1' }, 409)
        }
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: COMPOSER })
    await input.fill('What is a superblock?')
    await userEvent.keyboard('{Enter}')

    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent(
        'Not sent. Corvus is still answering in this chat, maybe in another tab. Your question is back in the box below.',
      )
    await expect.element(input).toHaveValue('What is a superblock?')
    // Only the composer holds it: no phantom question in the chat.
    expect(screen.getByText('What is a superblock?').elements()).toHaveLength(1)

    await input.click()
    await userEvent.keyboard('{Enter}')
    const question = makeMessage({
      id: 30,
      threadId: 't1',
      role: 'user',
      content: 'What is a superblock?',
    })
    sse.send({ type: 'user_message', message: question })
    sse.send({ type: 'event', event: { type: 'text', text: 'The file system’s header.' } })
    await expect.element(screen.getByText('The file system’s header.')).toBeVisible()
    await expect.element(screen.getByText(/Not sent\./)).not.toBeInTheDocument()
    await expect.element(input).toHaveValue('')
    sse.close()
  })

  it('brings a new chat’s question back in the chat it created when the server is down', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      onPostTurn: () => new Response('Bad gateway', { status: 502 }),
    })
    restoreApi = api.install()

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: COMPOSER })
    await input.fill('Start with page tables')
    await screen.getByRole('button', { name: 'Send message' }).click()

    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent(
        "Not sent. Can't reach the Corvus server. Your question is back in the box below.",
      )
    await expect.element(input).toHaveValue('Start with page tables')
    await screen.getByRole('button', { name: 'Dismiss' }).click()
    await expect.element(screen.getByText(/Not sent\./)).not.toBeInTheDocument()
    await expect.element(input).toHaveValue('Start with page tables')
  })

  it('gives a new chat’s question back and deletes the empty chat when Stop beats the create', async () => {
    await page.viewport(1440, 900)
    let releaseCreate = () => {}
    const createHeld = new Promise<void>((resolve) => {
      releaseCreate = resolve
    })
    const api = createFakeApi({ onCreateThread: () => createHeld })
    restoreApi = api.install()

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: COMPOSER })
    await input.fill('Why do page tables have levels?')
    await screen.getByRole('button', { name: 'Send message' }).click()
    await expect.element(input).toHaveValue('')

    await screen.getByRole('button', { name: 'Stop response' }).click()
    releaseCreate()

    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent(
        'Not sent. You stopped it before it was sent. Your question is back in the box below.',
      )
    await expect.element(input).toHaveValue('Why do page tables have levels?')
    expect(screen.getByText('Why do page tables have levels?').elements()).toHaveLength(1)
    await expect.element(screen.getByText(/Stopped/)).not.toBeInTheDocument()
    expect(api.threads).toHaveLength(0)
    expect(
      api.calls.some((c) => c.method === 'DELETE' && c.pathname === '/api/threads/thread-1'),
    ).toBe(true)
    expect(api.calls.some((c) => c.method === 'POST' && c.pathname.endsWith('/turn'))).toBe(false)
  })

  it('keeps what is typed in each chat apart, and across a reload', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      threads: [
        makeThread({ id: 't1', title: 'Inodes chat' }),
        makeThread({ id: 't2', title: 'Disks chat' }),
      ],
      messagesByThread: {
        t1: [makeMessage({ id: 1, threadId: 't1', role: 'assistant', content: 'Inodes answer.' })],
        t2: [makeMessage({ id: 2, threadId: 't2', role: 'assistant', content: 'Disks answer.' })],
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect.element(screen.getByText('Inodes answer.')).toBeVisible()
    const input = screen.getByRole('textbox', { name: COMPOSER })
    await input.fill('Half a thought about inodes')

    await screen.getByRole('button', { name: /switch chat/ }).click()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Disks chat/ })
      .click()
    await expect.element(screen.getByText('Disks answer.')).toBeVisible()
    await expect.element(input).toHaveValue('')
    await input.fill('Something on disks')

    await screen.getByRole('button', { name: /switch chat/ }).click()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Inodes chat/ })
      .click()
    await expect.element(screen.getByText('Inodes answer.')).toBeVisible()
    await expect.element(input).toHaveValue('Half a thought about inodes')

    await screen.unmount()
    resetChatDraftsStore()
    const reloaded = await render(<App />)
    await expect.element(reloaded.getByText('Inodes answer.')).toBeVisible()
    await expect
      .element(reloaded.getByRole('textbox', { name: COMPOSER }))
      .toHaveValue('Half a thought about inodes')
  })
})
