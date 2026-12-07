import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatProvider, Detection, TurnInput } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { describe, expect, it } from 'vitest'
import { AGENT_INSTRUCTIONS } from '../agent/prompt.ts'
import { getArtifact, saveGenerated } from '../generators/index.ts'
import { addSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/index.ts'
import { addMessage, createThread, getMessages, getThread, updateThread } from './threads.ts'
import { titleFromText } from './title.ts'
import { runChatTurn, savedArtifactTitle } from './turn.ts'

class FakeChatProvider implements ChatProvider {
  readonly id = 'fake-provider'
  readonly label = 'Fake Provider'
  async listModels() {
    return [
      { id: 'default', label: 'Default' },
      { id: 'sonnet', label: 'Sonnet', resolved: 'claude-sonnet-5-5' },
    ]
  }
  calls: TurnInput[] = []
  scriptedResponses: ((input: TurnInput) => AsyncIterable<ChatEvent>)[] = []

  async detect(): Promise<Detection> {
    return { available: true, detail: 'fake' }
  }

  async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
    this.calls.push(input)
    const handler = this.scriptedResponses.shift()
    if (!handler) {
      yield { type: 'done', status: 'completed' }
      return
    }
    yield* handler(input)
  }
}

describe('chat/turn', () => {
  it('tells the MCP server the thread and model, and records the reported model on artifacts', async () => {
    const db = openMemoryDb()
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-turn-artifact-'))
    try {
      await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: tempDir })
      writeFileSync(join(tempDir, 'a.md'), '# A\n')
      const provider = new FakeChatProvider()
      let savedId = ''
      provider.scriptedResponses.push(async function* (input) {
        yield { type: 'model', model: 'claude-sonnet-5-5-20261101' }
        // Stand-in for the CLI calling save_flashcards through MCP during the turn.
        const result = await saveGenerated(
          db,
          (id) => loadSource(db, id),
          {
            kind: 'flashcards',
            title: 'A',
            scope: {},
            payload: { cards: [{ front: 'f', back: 'b', citations: ['notes:a.md#L1'] }] },
          },
          {
            notebookId: input.mcpEnv?.CORVUS_NOTEBOOK_ID ?? 'missing',
            threadId: input.mcpEnv?.CORVUS_THREAD_ID ?? null,
            model: input.mcpEnv?.CORVUS_MODEL ?? null,
          },
        )
        if (result.ok) savedId = result.id
        yield { type: 'done', status: 'completed' }
      })

      const thread = createThread(db, { notebookId: 'default' })
      await runChatTurn(db, provider, thread.id, 'cards please', { model: 'sonnet' })

      expect(provider.calls[0]?.mcpEnv).toEqual({
        CORVUS_THREAD_ID: thread.id,
        CORVUS_NOTEBOOK_ID: 'default',
        CORVUS_MODEL: 'claude-sonnet-5-5',
        CORVUS_TURN_STARTED_AT: expect.any(String),
      })
      expect(getArtifact(db, savedId)).toMatchObject({
        threadId: thread.id,
        model: 'claude-sonnet-5-5-20261101',
      })
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
      db.close()
    }
  })

  it('system prompt contains the agent instructions and the digest', async () => {
    const db = openMemoryDb()
    const tempDir = mkdtempSync(join(tmpdir(), 'corvus-turn-digest-'))
    try {
      await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: tempDir })
      const provider = new FakeChatProvider()
      provider.scriptedResponses.push(async function* () {
        yield { type: 'text', text: 'Hello!' }
        yield { type: 'done', status: 'completed' }
      })

      const thread = createThread(db, { notebookId: 'default' })
      await runChatTurn(db, provider, thread.id, 'Hi there')

      expect(provider.calls).toHaveLength(1)
      const system = provider.calls[0]?.system ?? ''
      expect(system).toContain(AGENT_INSTRUCTIONS)
      expect(system).toContain('# Workspace digest')
      expect(system).toContain('## notes (folder)')
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
      db.close()
    }
  })

  it('history excludes the new message', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'assistant reply' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'prior user message' })
    addMessage(db, thread.id, { role: 'assistant', content: 'prior reply' })

    await runChatTurn(db, provider, thread.id, 'new user question')

    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0]?.history).toEqual([
      { role: 'user', content: 'prior user message' },
      { role: 'assistant', content: 'prior reply' },
    ])
    expect(provider.calls[0]?.prompt).toBe('new user question')

    // And messages in db has: prior user message, prior reply, new user question, assistant reply
    const msgs = getMessages(db, thread.id)
    expect(msgs.map((m) => m.content)).toEqual([
      'prior user message',
      'prior reply',
      'new user question',
      'assistant reply',
    ])
    db.close()
  })

  it('session id stored and passed as resume next turn', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    // Turn 1
    provider.scriptedResponses.push(async function* () {
      yield { type: 'session', sessionId: 'sess-12345' }
      yield { type: 'text', text: 'First answer' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, thread.id, 'Question 1')

    const updatedThread = getThread(db, thread.id)
    expect(updatedThread?.providerSession).toBe('sess-12345')
    expect(provider.calls[0]?.resume).toBeUndefined()

    // Turn 2
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Second answer' }
      yield { type: 'done', status: 'completed' }
    })

    await runChatTurn(db, provider, thread.id, 'Question 2')
    expect(provider.calls[1]?.resume).toBe('sess-12345')
    db.close()
  })

  it('assistant message stored with events', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    provider.scriptedResponses.push(async function* () {
      yield { type: 'thinking', text: 'Search ' }
      yield { type: 'thinking', text: 'first.' }
      yield { type: 'text', text: 'I will search.' }
      yield {
        type: 'tool_call',
        id: 'tc-1',
        name: 'search',
        input: { query: 'test' },
      }
      yield {
        type: 'tool_result',
        id: 'tc-1',
        output: 'found 1 hit',
        isError: false,
      }
      yield { type: 'text', text: ' Found it!' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    const result = await runChatTurn(db, provider, thread.id, 'Search something')

    expect(result.status).toBe('completed')
    expect(result.text).toBe('I will search. Found it!')

    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    const asstMsg = messages[1]
    expect(asstMsg?.role).toBe('assistant')
    expect(asstMsg?.content).toBe('I will search. Found it!')
    // Reasoning is stored for display, never counted as the answer's text.
    expect(asstMsg?.events).toEqual([
      { type: 'thinking', text: 'Search first.', at: 0, durationMs: expect.any(Number) },
      // `at` is where the call sat in the text: after "I will search."
      {
        type: 'tool_call',
        id: 'tc-1',
        name: 'search',
        input: { query: 'test' },
        at: 14,
        startedAt: expect.any(Number),
      },
      {
        type: 'tool_result',
        id: 'tc-1',
        output: 'found 1 hit',
        isError: false,
        durationMs: expect.any(Number),
      },
      { type: 'done', status: 'completed' },
    ])
    // The next turn's history carries the text only.
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Again.' }
      yield { type: 'done', status: 'completed' }
    })
    await runChatTurn(db, provider, thread.id, 'And again?')
    expect(provider.calls[1]?.history).toEqual([
      { role: 'user', content: 'Search something' },
      { role: 'assistant', content: 'I will search. Found it!' },
    ])
    db.close()
  })

  it('lastSeen updated only on completion', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    const thread = createThread(db, { notebookId: 'default' })
    updateThread(db, thread.id, { lastSeen: { initial: 'sha0' } })

    // Failed turn
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Oops' }
      yield { type: 'done', status: 'failed', error: 'boom' }
    })

    await runChatTurn(db, provider, thread.id, 'Fail turn')
    expect(getThread(db, thread.id)?.lastSeen).toEqual({ initial: 'sha0' })

    // Interrupted turn
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Wait' }
      yield { type: 'done', status: 'interrupted' }
    })

    await runChatTurn(db, provider, thread.id, 'Interrupted turn')
    expect(getThread(db, thread.id)?.lastSeen).toEqual({ initial: 'sha0' })

    // Completed turn
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Success' }
      yield { type: 'done', status: 'completed' }
    })

    await runChatTurn(db, provider, thread.id, 'Success turn')
    // No git sources registered in openMemoryDb, heads is {}
    expect(getThread(db, thread.id)?.lastSeen).toEqual({})
    db.close()
  })

  it('session-not-found retry happens once without resume and with history', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    const thread = createThread(db, { notebookId: 'default' })
    updateThread(db, thread.id, { providerSession: 'stale-session-id' })
    addMessage(db, thread.id, { role: 'user', content: 'older msg' })
    addMessage(db, thread.id, { role: 'assistant', content: 'older reply' })

    // Attempt 1: fails with session not found
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'failed', error: 'Session not found: stale-session-id' }
    })

    // Attempt 2: retry succeeds
    provider.scriptedResponses.push(async function* () {
      yield { type: 'session', sessionId: 'fresh-session-id' }
      yield { type: 'text', text: 'Retried successfully!' }
      yield { type: 'done', status: 'completed' }
    })

    const forwardedEvents: ChatEvent[] = []
    const result = await runChatTurn(db, provider, thread.id, 'Trigger retry', {
      onEvent: (e) => forwardedEvents.push(e),
    })

    expect(result.status).toBe('completed')
    expect(result.text).toBe('Retried successfully!')
    expect(provider.calls).toHaveLength(2)

    // Call 1 used resume
    expect(provider.calls[0]?.resume).toBe('stale-session-id')

    // Call 2 had no resume and carried history
    expect(provider.calls[1]?.resume).toBeUndefined()
    expect(provider.calls[1]?.history).toEqual([
      { role: 'user', content: 'older msg' },
      { role: 'assistant', content: 'older reply' },
    ])

    // Forwarded events should only be from the retry run
    expect(forwardedEvents).toEqual([
      { type: 'session', sessionId: 'fresh-session-id' },
      { type: 'text', text: 'Retried successfully!' },
      { type: 'done', status: 'completed' },
    ])

    // Provider session updated to fresh
    expect(getThread(db, thread.id)?.providerSession).toBe('fresh-session-id')
    db.close()
  })

  it('a retry answers the unanswered question at the end instead of storing it twice', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'failed', error: 'CLI crashed' }
    })
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'the answer' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    addMessage(db, thread.id, { role: 'user', content: 'earlier' })
    addMessage(db, thread.id, { role: 'assistant', content: 'earlier reply' })
    await runChatTurn(db, provider, thread.id, 'What is an inode?')
    expect(getMessages(db, thread.id).map((m) => m.content)).toEqual([
      'earlier',
      'earlier reply',
      'What is an inode?',
    ])

    const users: string[] = []
    await runChatTurn(db, provider, thread.id, 'ignored', {
      retry: true,
      onUserMessage: (m) => users.push(m.content),
    })
    expect(provider.calls[1]?.prompt).toBe('What is an inode?')
    expect(provider.calls[1]?.history).toEqual([
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'earlier reply' },
    ])
    expect(users).toEqual(['What is an inode?'])
    expect(getMessages(db, thread.id).map((m) => m.content)).toEqual([
      'earlier',
      'earlier reply',
      'What is an inode?',
      'the answer',
    ])
    db.close()
  })

  it('regenerating stores a further version, and only the latest counts as history', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'second take' }
      yield { type: 'done', status: 'completed' }
    })
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'next answer' }
      yield { type: 'done', status: 'completed' }
    })
    const thread = createThread(db, { notebookId: 'default' })
    updateThread(db, thread.id, { provider: 'fake-provider', providerSession: 'sess-1' })
    addMessage(db, thread.id, { role: 'user', content: 'q' })
    addMessage(db, thread.id, { role: 'assistant', content: 'first take' })

    await runChatTurn(db, provider, thread.id, 'ignored', { retry: true })
    expect(provider.calls[0]?.prompt).toBe('q')
    expect(provider.calls[0]?.history).toEqual([])
    // The session held the first take, so the regenerated turn starts fresh.
    expect(provider.calls[0]?.resume).toBeUndefined()
    expect(getMessages(db, thread.id).map((m) => `${m.role}:${m.content}`)).toEqual([
      'user:q',
      'assistant:first take',
      'assistant:second take',
    ])

    await runChatTurn(db, provider, thread.id, 'follow-up')
    expect(provider.calls[1]?.history).toEqual([
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'second take' },
    ])
    db.close()
  })

  it('failed turn returns error and keeps partial text', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Partial text before failure' }
      yield { type: 'done', status: 'failed', error: 'Network crashed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    const result = await runChatTurn(db, provider, thread.id, 'Will fail')

    expect(result.status).toBe('failed')
    expect(result.text).toBe('Partial text before failure')
    expect(result.error).toBe('Network crashed')

    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    expect(messages[1]?.role).toBe('assistant')
    expect(messages[1]?.content).toBe('Partial text before failure')
    db.close()
  })

  it('sets thread title from first user message (60 chars at most) if it has none', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    expect(thread.title).toBeNull()

    const longMessage = 'A'.repeat(80)
    await runChatTurn(db, provider, thread.id, longMessage)

    const updated = getThread(db, thread.id)
    expect(updated?.title).toBe(`${'A'.repeat(59)}…`)
    db.close()
  })

  it('cuts titles on a word boundary', () => {
    expect(titleFromText('Short question?')).toBe('Short question?')
    expect(
      titleFromText(
        'Where is my chapter 6 workbench file, and what is the next exercise? Two sentences.',
      ),
    ).toBe('Where is my chapter 6 workbench file, and what is the next…')
    expect(titleFromText('line one\n\nline two')).toBe('line one line two')
  })

  it('titles a question about Reader passages by its section and question, not the refs', () => {
    expect(
      titleFromText(
        'About `book:ch06/01-disks.md#bdddddd` (Disks · p. 249 · ¶ bdddddd):\n> Tracks hold sectors.\n\n' +
          'About `book:ch06/01-disks.md#beeeeee` (Disks · p. 250 · ¶ beeeeee):\n\nWhy sectors?',
      ),
    ).toBe('Disks: Why sectors?')
    expect(
      titleFromText('About `book:ch06/01-disks.md#bdddddd` (Disks · p. 249 · ¶ bdddddd):'),
    ).toBe('Disks')
    expect(
      titleFromText(
        'About `sysprog:ch6/load_buf.c` (load_buf.c):\n\nUsing tool `render_explorer` (Explorer):\n\nVisualize buffering',
      ),
    ).toBe('load_buf.c: Visualize buffering')
    expect(
      titleFromText('Using tool `git` (Git):\n\nTagged `#confused`:\n\nExplain my mistakes'),
    ).toBe('#confused: Explain my mistakes')
  })

  it('renames a new thread after the quiz or deck its first turn saved', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield {
        type: 'tool_call',
        id: 't1',
        name: 'mcp__corvus__save_flashcards',
        input: { title: 'Chapter 6 terms' },
      }
      yield { type: 'tool_result', id: 't1', output: 'saved', isError: false }
      yield { type: 'done', status: 'completed' }
    })
    const thread = createThread(db, { notebookId: 'default' })
    await runChatTurn(
      db,
      provider,
      thread.id,
      'Make a flashcard deck on sysprog:exercises/chapter06/README.md.',
    )
    expect(getThread(db, thread.id)?.title).toBe('Chapter 6 terms')
    db.close()
  })

  it('ignores failed saves when naming a thread', () => {
    expect(
      savedArtifactTitle([
        { type: 'tool_call', id: 'a', name: 'save_quiz', input: { title: 'Q' } },
        { type: 'tool_result', id: 'a', output: 'invalid', isError: true },
      ]),
    ).toBeNull()
  })

  it('calls onUserMessage and onAssistantMessage callbacks with stored rows', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Assistant response' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    let userMsgContent: string | undefined
    let asstMsgContent: string | undefined

    await runChatTurn(db, provider, thread.id, 'Hello world', {
      onUserMessage: (m) => {
        userMsgContent = m.content
      },
      onAssistantMessage: (m) => {
        asstMsgContent = m.content
      },
    })

    expect(userMsgContent).toBe('Hello world')
    expect(asstMsgContent).toBe('Assistant response')
    db.close()
  })

  it('records thread.provider when thread.provider is null', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Answer' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    expect(thread.provider).toBeNull()

    await runChatTurn(db, provider, thread.id, 'Hello')
    expect(getThread(db, thread.id)?.provider).toBe('fake-provider')
    db.close()
  })

  it('passes model through from opts or thread.model to provider.turn', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    // 1. Model from opts
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'completed' }
    })
    const t1 = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, t1.id, 'Msg 1', { model: 'sonnet' })
    expect(provider.calls[0]?.model).toBe('sonnet')

    // 2. Model from thread.model when opts.model is omitted
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'completed' }
    })
    const t2 = createThread(db, { notebookId: 'default', model: 'haiku' })
    await runChatTurn(db, provider, t2.id, 'Msg 2')
    expect(provider.calls[1]?.model).toBe('haiku')

    // 3. opts.model overrides thread.model
    provider.scriptedResponses.push(async function* () {
      yield { type: 'done', status: 'completed' }
    })
    await runChatTurn(db, provider, t2.id, 'Msg 3', { model: 'opus' })
    expect(provider.calls[2]?.model).toBe('opus')

    db.close()
  })

  it('passes effort and fastMode through from opts or thread to provider.turn and saves on message', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()

    // 1. From opts
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Reply 1' }
      yield { type: 'done', status: 'completed' }
    })
    const t1 = createThread(db, { notebookId: 'default' })
    await runChatTurn(db, provider, t1.id, 'Msg 1', { effort: 'high', fastMode: true })
    expect(provider.calls[0]?.effort).toBe('high')
    expect(provider.calls[0]?.fastMode).toBe(true)
    const msgs1 = getMessages(db, t1.id)
    expect(msgs1[1]?.effort).toBe('high')
    expect(msgs1[1]?.fastMode).toBe(true)

    // 2. From thread when opts are omitted
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Reply 2' }
      yield { type: 'done', status: 'completed' }
    })
    const t2 = createThread(db, { notebookId: 'default', effort: 'low', fastMode: false })
    await runChatTurn(db, provider, t2.id, 'Msg 2')
    expect(provider.calls[1]?.effort).toBe('low')
    expect(provider.calls[1]?.fastMode).toBe(false)
    const msgs2 = getMessages(db, t2.id)
    expect(msgs2[1]?.effort).toBe('low')
    expect(msgs2[1]?.fastMode).toBe(false)

    // 3. opts.effort 'default' clears effort
    provider.scriptedResponses.push(async function* () {
      yield { type: 'text', text: 'Reply 3' }
      yield { type: 'done', status: 'completed' }
    })
    await runChatTurn(db, provider, t2.id, 'Msg 3', { effort: 'default' })
    expect(provider.calls[2]?.effort).toBeUndefined()
    const msgs3 = getMessages(db, t2.id)
    expect(msgs3[3]?.effort).toBeNull()

    db.close()
  })

  it('captures model event, forwards to onEvent, and stores on assistant message', async () => {
    const db = openMemoryDb()
    const provider = new FakeChatProvider()
    provider.scriptedResponses.push(async function* () {
      yield { type: 'model', model: 'claude-sonnet-4-4' }
      yield { type: 'text', text: 'I am Sonnet.' }
      yield { type: 'done', status: 'completed' }
    })

    const thread = createThread(db, { notebookId: 'default' })
    const forwardedEvents: ChatEvent[] = []
    const result = await runChatTurn(db, provider, thread.id, 'Who are you?', {
      onEvent: (e) => forwardedEvents.push(e),
    })

    expect(result.status).toBe('completed')
    expect(result.model).toBe('claude-sonnet-4-4')
    expect(forwardedEvents).toContainEqual({ type: 'model', model: 'claude-sonnet-4-4' })

    const messages = getMessages(db, thread.id)
    expect(messages).toHaveLength(2)
    const asst = messages[1]
    expect(asst?.role).toBe('assistant')
    expect(asst?.model).toBe('claude-sonnet-4-4')
    db.close()
  })
})
