import type { TurnRequest } from '@corvus/shared/chat'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import {
  createFakeApi,
  createSseStream,
  jsonResponse,
  makeMessage,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

describe('Chat streaming', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('streams text and tool calls, then collapses tools and shows the model tag on completion', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Streaming chat' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('How does load_buf work?')
    await screen.getByRole('button', { name: 'Send message' }).click()

    sse.send({
      type: 'user_message',
      message: makeMessage({
        id: 10,
        threadId: 't1',
        role: 'user',
        content: 'How does load_buf work?',
      }),
    })
    sse.send({
      type: 'event',
      event: {
        type: 'tool_call',
        id: 'tc1',
        name: 'mcp__corvus__search',
        input: { query: 'load_buf' },
      },
    })
    sse.send({
      type: 'event',
      event: {
        type: 'tool_result',
        id: 'tc1',
        output: 'sysprog:src/io.c#L4-9  [work]\n  …«load_buf»…',
        isError: false,
      },
    })
    sse.send({
      type: 'event',
      event: { type: 'tool_call', id: 'tc2', name: 'read', input: { ref: 'sysprog:src/io.c' } },
    })
    sse.send({
      type: 'event',
      event: { type: 'tool_result', id: 'tc2', output: 'int read_all...', isError: false },
    })

    // Live tool lines appear while streaming
    await expect.element(screen.getByText('Searched “load_buf” · 1 hit')).toBeVisible()
    await expect.element(screen.getByText('Read io.c')).toBeVisible()

    // Text streams incrementally
    sse.send({ type: 'event', event: { type: 'text', text: 'It fills the buffer ' } })
    await expect.element(screen.getByText('It fills the buffer')).toBeVisible()
    sse.send({ type: 'event', event: { type: 'text', text: 'via read(2).' } })
    await expect.element(screen.getByText('It fills the buffer via read(2).')).toBeVisible()
    // A caret follows the streaming text until the turn ends.
    expect(document.querySelector('.message-card--streaming')).not.toBeNull()

    // Finish turn with done + stored assistant message
    const storedAssistant = makeMessage({
      id: 11,
      threadId: 't1',
      role: 'assistant',
      content: 'It fills the buffer via read(2).',
      events: [
        { type: 'tool_call', id: 'tc1', name: 'mcp__corvus__search', input: { query: 'load_buf' } },
        { type: 'tool_result', id: 'tc1', output: '1 hit', isError: false },
        { type: 'tool_call', id: 'tc2', name: 'read', input: { ref: 'sysprog:src/io.c' } },
        { type: 'tool_result', id: 'tc2', output: 'int read_all...', isError: false },
      ],
      model: 'claude-opus-5-5',
      effort: 'high',
      fastMode: false,
    })
    api.messagesByThread.set('t1', [
      makeMessage({ id: 10, threadId: 't1', role: 'user', content: 'How does load_buf work?' }),
      storedAssistant,
    ])
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.send({ type: 'assistant_message', message: storedAssistant })
    sse.close()

    // Tools collapse into a summary and model tag appears on the stored message
    await expect.element(screen.getByRole('button', { name: 'Searched 1 · read 1' })).toBeVisible()
    await expect.element(screen.getByText('Opus 5.5 · high')).toBeVisible()
    expect(document.querySelector('.message-card--streaming')).toBeNull()
    await expect.element(screen.getByRole('button', { name: 'Send message' })).toBeVisible()
  })

  it('asks an unanswered question again in place, without storing it twice', async () => {
    await page.viewport(1440, 900)
    const question = makeMessage({
      id: 20,
      threadId: 't1',
      role: 'user',
      content: 'What is an inode?',
    })
    const bodies: TurnRequest[] = []
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Unanswered' })],
      messagesByThread: { t1: [question] },
      onPostTurn: (_id, body) => {
        bodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect.element(screen.getByText('No answer was saved for this question.')).toBeVisible()
    await screen.getByRole('button', { name: 'Try again' }).click()

    expect(bodies).toEqual([expect.objectContaining({ text: 'What is an inode?', retry: true })])
    sse.send({ type: 'user_message', message: question })
    sse.send({ type: 'event', event: { type: 'text', text: 'A file’s metadata record.' } })
    await expect.element(screen.getByText('A file’s metadata record.')).toBeVisible()
    await expect
      .element(screen.getByText('No answer was saved for this question.'))
      .not.toBeInTheDocument()
    expect(screen.getByText('What is an inode?').elements()).toHaveLength(1)
  })

  it('keeps each regenerated answer as a version to page through', async () => {
    await page.viewport(1440, 900)
    const question = makeMessage({ id: 30, threadId: 't1', role: 'user', content: 'Why inodes?' })
    const first = makeMessage({ id: 31, threadId: 't1', role: 'assistant', content: 'First take.' })
    const second = makeMessage({
      id: 32,
      threadId: 't1',
      role: 'assistant',
      content: 'Second take.',
    })
    const bodies: TurnRequest[] = []
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Versions' })],
      messagesByThread: { t1: [question, first] },
      onPostTurn: (_id, body) => {
        bodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect.element(screen.getByText('First take.')).toBeVisible()
    await screen.getByRole('button', { name: 'Regenerate response' }).click()
    expect(bodies).toEqual([expect.objectContaining({ text: 'Why inodes?', retry: true })])

    // The new answer streams in the old one's place.
    sse.send({ type: 'event', event: { type: 'text', text: 'Second take.' } })
    await expect.element(screen.getByText('Second take.')).toBeVisible()
    await expect.element(screen.getByText('First take.')).not.toBeInTheDocument()

    api.messagesByThread.set('t1', [question, first, second])
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.send({ type: 'assistant_message', message: second })
    sse.close()

    const versions = screen.getByRole('group', { name: 'Answer versions' })
    await expect.element(versions).toHaveTextContent('2 / 2')
    await versions.getByRole('button', { name: 'Previous version' }).click()
    await expect.element(screen.getByText('First take.')).toBeVisible()
    await expect.element(versions).toHaveTextContent('1 / 2')
    expect(screen.getByText('Why inodes?').elements()).toHaveLength(1)
  })

  it('shows Failed on stream error and Stopped when Stop is clicked', async () => {
    await page.viewport(1440, 900)
    let turnCount = 0
    const firstSse = createSseStream()
    const secondSse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Error and stop' })],
      messagesByThread: { t1: [] },
      onPostTurn: () => {
        turnCount += 1
        return sseResponse(turnCount === 1 ? firstSse.stream : secondSse.stream)
      },
      onCancelTurn: () => {
        secondSse.send({ type: 'event', event: { type: 'done', status: 'interrupted' } })
        secondSse.close()
        return { cancelled: true }
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })

    // 1. Failure
    await input.fill('Trigger failure')
    await userEvent.keyboard('{Enter}')
    firstSse.send({
      type: 'event',
      event: { type: 'done', status: 'failed', error: 'CLI crashed' },
    })
    firstSse.close()
    await expect.element(screen.getByRole('alert')).toHaveTextContent('Failed: CLI crashed')

    // 2. Stop
    await input.fill('Long running question')
    await userEvent.keyboard('{Enter}')
    secondSse.send({ type: 'event', event: { type: 'text', text: 'Partial answer…' } })
    await expect.element(screen.getByText('Partial answer…')).toBeVisible()

    const stopBtn = screen.getByRole('button', { name: 'Stop response' })
    await expect.element(stopBtn).toBeVisible()
    await stopBtn.click()

    await expect.element(screen.getByText('Stopped')).toBeVisible()
    expect(
      api.calls.some((c) => c.method === 'POST' && c.pathname === '/api/threads/t1/cancel'),
    ).toBe(true)
  })

  it('stops a turn the server had not opened yet once it opens, keeping the question', async () => {
    await page.viewport(1440, 900)
    const question = makeMessage({ id: 40, threadId: 't1', role: 'user', content: 'Explain TLBs' })
    const stopped = makeMessage({
      id: 41,
      threadId: 't1',
      role: 'assistant',
      content: '',
      events: [{ type: 'done', status: 'interrupted' }],
    })
    const sse = createSseStream()
    let openTurn = () => {}
    let turnSignal: AbortSignal | undefined
    let cancels = 0
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Early stop' })],
      messagesByThread: { t1: [] },
      onPostTurn: (_id, _body, signal) => {
        turnSignal = signal
        return new Promise<Response>((resolve) => {
          openTurn = () => resolve(sseResponse(sse.stream))
        })
      },
      onCancelTurn: () => {
        cancels += 1
        if (cancels === 1) return { cancelled: false }
        api.messagesByThread.set('t1', [question, stopped])
        sse.send({ type: 'event', event: { type: 'done', status: 'interrupted' } })
        sse.send({ type: 'assistant_message', message: stopped })
        sse.close()
        return { cancelled: true }
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Explain TLBs')
    await screen.getByRole('button', { name: 'Send message' }).click()
    await screen.getByRole('button', { name: 'Stop response' }).click()
    await expect.poll(() => cancels).toBe(1)
    expect(turnSignal?.aborted).toBe(false)

    openTurn()
    api.messagesByThread.set('t1', [question])
    sse.send({ type: 'user_message', message: question })

    await expect.poll(() => cancels).toBe(2)
    await expect.element(screen.getByText('Stopped')).toBeVisible()
    await expect.element(screen.getByText('Explain TLBs')).toBeVisible()
    expect(turnSignal?.aborted).toBe(false)
    await expect.element(screen.getByRole('button', { name: 'Send message' })).toBeVisible()
  })

  it('gives the question back when the server refuses a turn that Stop was waiting on', async () => {
    await page.viewport(1440, 900)
    let refuseTurn = () => {}
    let cancels = 0
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Refused after stop' })],
      messagesByThread: { t1: [] },
      onPostTurn: () =>
        new Promise<Response>((resolve) => {
          refuseTurn = () =>
            resolve(jsonResponse({ error: 'A turn is already in progress for thread: t1' }, 409))
        }),
      onCancelTurn: () => {
        cancels += 1
        return { cancelled: false }
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Explain page faults')
    await screen.getByRole('button', { name: 'Send message' }).click()
    await screen.getByRole('button', { name: 'Stop response' }).click()
    await expect.poll(() => cancels).toBe(1)

    refuseTurn()
    await expect
      .element(screen.getByRole('alert'))
      .toHaveTextContent(
        'Not sent. Corvus is still answering in this chat, maybe in another tab. Your question is back in the box below.',
      )
    await expect.element(input).toHaveValue('Explain page faults')
    expect(cancels).toBe(1)
  })

  it('keeps how a saved answer ended after a reload, with Try again on the last one', async () => {
    await page.viewport(1440, 900)
    const bodies: TurnRequest[] = []
    const sse = createSseStream()
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Saved endings' })],
      messagesByThread: {
        t1: [
          makeMessage({ id: 1, role: 'user', content: 'Fix the typo in notes' }),
          makeMessage({
            id: 2,
            role: 'assistant',
            content: '',
            events: [
              { type: 'tool_call', id: 'e1', name: 'read', input: { ref: 'notes:a.md' } },
              { type: 'tool_result', id: 'e1', output: 'text', isError: false },
              { type: 'tool_call', id: 'e2', name: 'read', input: { ref: 'notes:b.md' } },
              { type: 'done', status: 'interrupted' },
            ],
          }),
          makeMessage({ id: 3, role: 'user', content: 'What is an inode?' }),
          makeMessage({
            id: 4,
            role: 'assistant',
            content: 'An inode is',
            events: [{ type: 'done', status: 'failed', error: 'Rate limited' }],
          }),
        ],
      },
      onPostTurn: (_id, body) => {
        bodies.push(body)
        return sseResponse(sse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect.element(screen.getByText(/^Stopped during/).first()).toBeVisible()
    expect(screen.getByText('No text in this answer.').elements()).toHaveLength(0)
    await expect
      .element(screen.getByRole('alert').getByText('Failed: Rate limited', { exact: true }))
      .toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' }).elements()).toHaveLength(1)

    await screen.getByRole('button', { name: 'Try again' }).click()
    expect(bodies).toEqual([expect.objectContaining({ text: 'What is an inode?', retry: true })])
    sse.close()
  })

  it('says why an answer cut off when Corvus closed stopped', async () => {
    const api = createFakeApi({
      threads: [makeThread({ id: 't1', title: 'Cut off' })],
      messagesByThread: {
        t1: [
          makeMessage({ id: 1, role: 'user', content: 'What is an inode?' }),
          makeMessage({
            id: 2,
            role: 'assistant',
            content: 'An inode is',
            events: [
              {
                type: 'done',
                status: 'interrupted',
                error: 'Corvus closed before this answer finished.',
              },
            ],
          }),
        ],
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    await expect
      .element(
        screen.getByText('Stopped: Corvus closed before this answer finished.', { exact: true }),
      )
      .toBeVisible()
  })

  it('creates a thread from New chat and updates the URL without a loading flash', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const api = createFakeApi({
      onPostTurn: () => sseResponse(sse.stream),
    })
    restoreApi = api.install()

    const screen = await render(<App />)
    await expect.element(screen.getByText('Where am I?')).toBeVisible()

    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Start a brand new thread')
    await screen.getByRole('button', { name: 'Send message' }).click()

    await expect.element(screen.getByText('Start a brand new thread')).toBeVisible()
    await expect.element(screen.getByText('Thinking…')).toBeVisible()

    // URL changed to the created thread and never showed Loading chat…
    const created = api.threads[0]
    expect(created).toBeDefined()
    expect(window.location.hash).toBe(`#/n/default/chat/${created?.id}`)
    expect(document.body.textContent).not.toContain('Loading chat…')
    expect(
      api.calls.some((c) => c.method === 'GET' && c.pathname === `/api/threads/${created?.id}`),
    ).toBe(false)

    sse.send({ type: 'event', event: { type: 'text', text: 'Hello from new thread.' } })
    await expect.element(screen.getByText('Hello from new thread.')).toBeVisible()
    sse.close()
  })

  it('re-attaches to a running turn when leaving a chat and returning', async () => {
    await page.viewport(1440, 900)
    const postSse = createSseStream()
    const attachSse = createSseStream()
    let attachCalls = 0
    const t1 = makeThread({ id: 't1', title: 'Running chat' })
    const t2 = makeThread({ id: 't2', title: 'Other chat' })
    const userMsg = makeMessage({ id: 20, threadId: 't1', role: 'user', content: 'Keep running' })

    const api = createFakeApi({
      threads: [t1, t2],
      messagesByThread: {
        t1: [],
        t2: [makeMessage({ id: 21, threadId: 't2', role: 'assistant', content: 'Idle chat.' })],
      },
      onPostTurn: () => {
        t1.running = true
        api.messagesByThread.set('t1', [userMsg])
        return sseResponse(postSse.stream)
      },
      onAttachTurn: () => {
        attachCalls += 1
        return sseResponse(attachSse.stream)
      },
    })
    restoreApi = api.install()
    window.location.hash = '#/chat/t1'

    const screen = await render(<App />)
    const input = screen.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Keep running')
    await userEvent.keyboard('{Enter}')

    postSse.send({ type: 'user_message', message: userMsg })
    postSse.send({ type: 'event', event: { type: 'text', text: 'Part 1… ' } })
    await expect.element(screen.getByText('Part 1…')).toBeVisible()

    // Leave for another chat
    await screen.getByRole('button', { name: /switch chat/ }).click()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Other chat/ })
      .click()
    await expect.element(screen.getByText('Idle chat.')).toBeVisible()

    // Come back to the running chat -> attaches via GET /api/threads/t1/turn
    // The switcher shows that the chat left behind is still answering.
    await screen.getByRole('button', { name: /switch chat \(a chat is answering\)/ }).click()
    await page
      .getByRole('dialog', { name: 'Chats' })
      .getByRole('button', { name: /^Running chat/ })
      .click()
    await expect.element(screen.getByText('Keep running')).toBeVisible()
    expect(attachCalls).toBe(1)

    // Replay + finish on the attached stream
    attachSse.send({ type: 'event', event: { type: 'text', text: 'Part 1… Part 2 done.' } })
    await expect.element(screen.getByText('Part 1… Part 2 done.')).toBeVisible()

    const finishedAssistant = makeMessage({
      id: 22,
      threadId: 't1',
      role: 'assistant',
      content: 'Part 1… Part 2 done.',
      model: 'claude-opus-5-5',
    })
    t1.running = false
    api.messagesByThread.set('t1', [userMsg, finishedAssistant])
    attachSse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    attachSse.send({ type: 'assistant_message', message: finishedAssistant })
    attachSse.close()

    await expect.element(screen.getByText('Opus 5.5')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Send message' })).toBeVisible()
  })
})
