import type { DatabaseSync } from 'node:sqlite'
import type { ChatHistoryMessage, ChatProvider } from '@corvus/provider-core/types'
import type { ChatEvent, ReadingContext, ReviewContext } from '@corvus/shared/chat'
import { buildDigest } from '../agent/digest.ts'
import { buildSystemPrompt } from '../agent/prompt.ts'
import { reviewHeader } from '../agent/review.ts'
import { readingHeader } from '../agent/study.ts'
import { createToolContext } from '../agent/tools.ts'
import { getArtifact, setArtifactModel } from '../generators/index.ts'
import { createEventStamper, storedEvents } from './events.ts'
import type { Message } from './threads.ts'
import { addMessage, getMessages, getThread, updateThread } from './threads.ts'
import { titleFromText } from './title.ts'

export type TurnCallbacks = {
  onEvent?: (e: ChatEvent) => unknown
  onUserMessage?: (m: Message) => unknown
  onAssistantMessage?: (m: Message) => unknown
}

export function isSessionNotFoundError(error: string | undefined): boolean {
  if (!error) return false
  const lower = error.toLowerCase()
  if (!lower.includes('session')) return false
  return (
    lower.includes('not found') ||
    lower.includes('no conversation') ||
    lower.includes('does not exist')
  )
}

/** The title of the first quiz or deck a turn saved, if any. */
export function savedArtifactTitle(events: readonly ChatEvent[]): string | null {
  const titles = new Map<string, string>()
  for (const event of events) {
    if (event.type === 'tool_call' && /(?:^|__)save_(?:quiz|flashcards)$/.test(event.name)) {
      const input = event.input
      if (typeof input === 'object' && input !== null && 'title' in input) {
        const title = input.title
        if (typeof title === 'string' && title.trim()) titles.set(event.id, title.trim())
      }
    } else if (event.type === 'tool_result' && !event.isError) {
      const title = titles.get(event.id)
      if (title) return title
    }
  }
  return null
}

/** The last user message when only answers follow it; -1 when there is none. */
function lastQuestionIndex(messages: readonly Message[]): number {
  let i = messages.length - 1
  while (i >= 0 && messages[i]?.role === 'assistant') i -= 1
  return i
}

/**
 * Messages as the conversation went on: of several answers to one question (regenerated
 * versions, stored one after another), only the latest.
 */
export function latestVersions<T extends { role: string }>(messages: readonly T[]): T[] {
  return messages.filter(
    (m, i) => !(m.role === 'assistant' && messages[i + 1]?.role === 'assistant'),
  )
}

export async function runChatTurn(
  db: DatabaseSync,
  provider: ChatProvider,
  threadId: string,
  userText: string,
  opts?: {
    signal?: AbortSignal
    model?: string
    effort?: string
    fastMode?: boolean
    /** 'web' when a browser watches the turn: render_explorer then waits for its report. */
    viewer?: 'web'
    /** Answer the thread's last question again (unanswered, or regenerating) instead of adding `userText`. */
    retry?: boolean
    /** What the Reader has open beside the chat; the agent gets it ahead of the message. */
    reading?: ReadingContext
    /** What Review has on screen beside the chat (M18); the agent gets it ahead of the message. */
    review?: ReviewContext
  } & TurnCallbacks,
): Promise<{
  text: string
  events: ChatEvent[]
  status: 'completed' | 'interrupted' | 'failed'
  error?: string
  model?: string
  effort?: string
  fastMode?: boolean
}> {
  const thread = getThread(db, threadId)
  if (!thread) {
    throw new Error(`Thread not found: ${threadId}`)
  }

  // Record provider id on thread if null, or clear stale resume session when switching provider.
  if (thread.provider === null) {
    updateThread(db, threadId, { provider: provider.id })
    thread.provider = provider.id
  } else if (thread.provider !== provider.id) {
    updateThread(db, threadId, { provider: provider.id, providerSession: null })
    thread.provider = provider.id
    thread.providerSession = null
  }

  const selectedModel = opts?.model ?? thread.model ?? undefined
  const rawEffort = opts?.effort ?? thread.effort ?? undefined
  const selectedEffort = rawEffort === 'default' ? undefined : rawEffort
  const selectedFastMode = opts?.fastMode ?? thread.fastMode

  // Title a new thread from its first message; a quiz or deck it saves renames it below.
  const autoTitled = thread.title === null
  if (autoTitled) {
    const title = titleFromText(userText)
    updateThread(db, threadId, { title })
    thread.title = title
  }

  // history = previous messages (excluding the new one) as {role, content}
  const stored = getMessages(db, threadId)
  // A retry answers the last question again rather than asking it twice: one left without an
  // answer, or (regenerating) one already answered, whose new answer is stored as a further
  // version right after the others.
  const retryAt = opts?.retry ? lastQuestionIndex(stored) : -1
  const retried = retryAt >= 0 ? stored[retryAt] : undefined
  const prevMessages = retried ? stored.slice(0, retryAt) : stored
  if (retried && retryAt < stored.length - 1 && thread.providerSession) {
    // The provider's session holds the earlier answer; replay history without it instead.
    updateThread(db, threadId, { providerSession: null })
    thread.providerSession = null
  }
  const question = retried?.content ?? userText
  const history: ChatHistoryMessage[] = latestVersions(prevMessages).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  // Store the user message first
  const userMessage = retried ?? addMessage(db, threadId, { role: 'user', content: question })
  await opts?.onUserMessage?.(userMessage)

  // The digest covers the thread's notebook only.
  const toolCtx = createToolContext(db, thread.notebookId)
  const digest = await buildDigest(db, thread.notebookId, toolCtx.loadSource, {
    lastSeen: thread.lastSeen,
  })
  const system = buildSystemPrompt(digest.text)
  // The Reader's place, or Review's screen, goes to the agent with this message only; the thread
  // keeps what was typed.
  const header = opts?.reading
    ? await readingHeaderFor(toolCtx, opts.reading)
    : opts?.review
      ? reviewHeaderFor(db, thread.notebookId, opts.review)
      : null
  const prompt = header ? `${header}\n\n${question}` : question

  const resumeId = thread.providerSession ?? undefined

  // Tell this turn's MCP server who is asking, so save_* tools can record the thread and a
  // best guess at the model; the model is corrected below once the provider reports it.
  const turnStartedAt = new Date().toISOString()
  const modelOption = (await provider.listModels()).find(
    (m) => m.id === (selectedModel ?? 'default'),
  )
  const mcpEnv: Record<string, string> = {
    CORVUS_THREAD_ID: threadId,
    CORVUS_NOTEBOOK_ID: thread.notebookId,
  }
  const modelGuess = modelOption?.resolved ?? selectedModel
  if (modelGuess && modelGuess !== 'default') mcpEnv.CORVUS_MODEL = modelGuess
  if (opts?.viewer === 'web') mcpEnv.CORVUS_VIEWER = 'web'
  mcpEnv.CORVUS_TURN_STARTED_AT = turnStartedAt

  async function executeTurn(currentResume: string | undefined): Promise<{
    text: string
    events: ChatEvent[]
    status: 'completed' | 'interrupted' | 'failed'
    error?: string
    sessionNotFound: boolean
    reportedModel?: string
  }> {
    let text = ''
    const events: ChatEvent[] = []
    let status: 'completed' | 'interrupted' | 'failed' = 'completed'
    let error: string | undefined
    let reportedModel: string | undefined
    const stamp = createEventStamper()

    try {
      for await (const raw of provider.turn({
        prompt,
        system,
        history,
        resume: currentResume,
        model: selectedModel,
        effort: selectedEffort,
        fastMode: selectedFastMode,
        mcpEnv,
        signal: opts?.signal,
      })) {
        // Where a call or thinking sat in the answer, so it renders at that point, and
        // how long tools and thinking took (M25).
        for (const event of stamp(raw, text.length)) {
          if (
            event.type === 'done' &&
            event.status === 'failed' &&
            currentResume &&
            isSessionNotFoundError(event.error)
          ) {
            return {
              text,
              events,
              status: 'failed',
              error: event.error,
              sessionNotFound: true,
              reportedModel,
            }
          }

          await opts?.onEvent?.(event)
          events.push(event)

          if (event.type === 'text') {
            text += event.text
          } else if (event.type === 'session') {
            updateThread(db, threadId, { providerSession: event.sessionId })
          } else if (event.type === 'model') {
            reportedModel = event.model
          } else if (event.type === 'done') {
            status = event.status
            error = event.error
          }
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      if (currentResume && isSessionNotFoundError(errMsg)) {
        return {
          text,
          events,
          status: 'failed',
          error: errMsg,
          sessionNotFound: true,
          reportedModel,
        }
      }
      for (const doneEvent of stamp(
        { type: 'done', status: 'failed', error: errMsg },
        text.length,
      )) {
        await opts?.onEvent?.(doneEvent)
        events.push(doneEvent)
      }
      return {
        text,
        events,
        status: 'failed',
        error: errMsg,
        sessionNotFound: false,
        reportedModel,
      }
    }

    return {
      text,
      events,
      status,
      error,
      sessionNotFound: false,
      reportedModel,
    }
  }

  let result = await executeTurn(resumeId)

  // If the turn failed AND a resume id was used AND the error suggests the session wasn't found,
  // retry ONCE without resume (history replay) and forward that run's events instead.
  if (result.sessionNotFound && resumeId) {
    updateThread(db, threadId, { providerSession: null })
    result = await executeTurn(undefined)
  }

  if (result.reportedModel) {
    setArtifactModel(db, threadId, turnStartedAt, result.reportedModel)
  }

  // "Make a flashcard deck on sysprog:…" says less than the deck's own title.
  const artifactTitle = autoTitled ? savedArtifactTitle(result.events) : null
  if (artifactTitle) updateThread(db, threadId, { title: titleFromText(artifactTitle) })

  // Thinking is kept for display only: never sent back as history, never part of the text.
  const toolEvents = storedEvents(result.events)

  if (result.status === 'completed') {
    const assistantMessage = addMessage(db, threadId, {
      role: 'assistant',
      content: result.text,
      events: toolEvents.length > 0 ? toolEvents : null,
      model: result.reportedModel ?? null,
      effort: selectedEffort ?? null,
      fastMode: selectedFastMode,
    })
    await opts?.onAssistantMessage?.(assistantMessage)
    updateThread(db, threadId, { lastSeen: digest.heads })
    return {
      text: result.text,
      events: result.events,
      status: 'completed',
      model: result.reportedModel,
      effort: selectedEffort,
      fastMode: selectedFastMode,
    }
  }

  // On failed/interrupted still store whatever text arrived (if any) as an assistant message
  // and return the error; don't update lastSeen.
  if (result.text.length > 0) {
    const assistantMessage = addMessage(db, threadId, {
      role: 'assistant',
      content: result.text,
      events: toolEvents.length > 0 ? toolEvents : null,
      model: result.reportedModel ?? null,
      effort: selectedEffort ?? null,
      fastMode: selectedFastMode,
    })
    await opts?.onAssistantMessage?.(assistantMessage)
  }

  return {
    text: result.text,
    events: result.events,
    status: result.status,
    error: result.error,
    model: result.reportedModel,
    effort: selectedEffort,
    fastMode: selectedFastMode,
  }
}

function reviewHeaderFor(
  db: DatabaseSync,
  notebookId: string,
  review: ReviewContext,
): string | null {
  const artifact = getArtifact(db, review.artifactId)
  return artifact && artifact.notebookId === notebookId ? reviewHeader(artifact, review) : null
}

async function readingHeaderFor(
  ctx: ReturnType<typeof createToolContext>,
  reading: ReadingContext,
): Promise<string | null> {
  const source = await ctx.loadSource(reading.bookId).catch(() => null)
  return source?.kind === 'book'
    ? readingHeader(source, reading, { db: ctx.db, notebookId: ctx.notebookId })
    : null
}
