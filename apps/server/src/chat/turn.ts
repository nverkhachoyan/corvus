import type { DatabaseSync } from 'node:sqlite'
import type { ChatHistoryMessage, ChatProvider } from '@corvus/provider-core/types'
import type { ChatEvent, ReadingContext, ReviewContext } from '@corvus/shared/chat'
import { buildDigest } from '../agent/digest.ts'
import { buildSystemPrompt } from '../agent/prompt.ts'
import { reviewHeader } from '../agent/review.ts'
import { readingHeader } from '../agent/study.ts'
import { createToolContext } from '../agent/tools.ts'
import { getArtifact, setArtifactModel } from '../artifacts/store.ts'
import { knownTimeZone } from '../learner-time.ts'
import { recoverTurnDrafts, startTurnDraft, type TurnDraft } from './drafts.ts'
import { createEventStamper, storedEvents } from './events.ts'
import type { Message } from './threads.ts'
import { addMessage, getMessages, getThread, updateThread } from './threads.ts'
import { titleFromText } from './title.ts'

export type TurnCallbacks = {
  onEvent?: (e: ChatEvent) => unknown
  onUserMessage?: (m: Message) => unknown
  onAssistantMessage?: (m: Message) => unknown
}

function isSessionNotFoundError(error: string | undefined): boolean {
  if (!error) return false
  const lower = error.toLowerCase()
  if (!lower.includes('session')) return false
  return (
    lower.includes('not found') ||
    lower.includes('no conversation') ||
    lower.includes('does not exist')
  )
}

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

function lastQuestionIndex(messages: readonly Message[]): number {
  let i = messages.length - 1
  while (i >= 0 && messages[i]?.role === 'assistant') i -= 1
  return i
}

// Collapses consecutive regenerated assistant versions down to the latest answer per question.
function latestVersions<T extends { role: string }>(messages: readonly T[]): T[] {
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
    viewer?: 'web'
    /** The learner's IANA time zone; ignored when this runtime doesn't know it. */
    timeZone?: string
    retry?: boolean
    reading?: ReadingContext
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
  // An answer cut off by a crash goes back in before this question.
  recoverTurnDrafts(db, { threadId })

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

  const autoTitled = thread.title === null
  if (autoTitled) {
    const title = titleFromText(userText)
    updateThread(db, threadId, { title })
    thread.title = title
  }

  const stored = getMessages(db, threadId)
  const retryAt = opts?.retry ? lastQuestionIndex(stored) : -1
  const retried = retryAt >= 0 ? stored[retryAt] : undefined
  const prevMessages = retried ? stored.slice(0, retryAt) : stored
  if (retried && retryAt < stored.length - 1 && thread.providerSession) {
    // Drop the provider session when regenerating so history replays without the prior answer.
    updateThread(db, threadId, { providerSession: null })
    thread.providerSession = null
  }
  const question = retried?.content ?? userText
  const history: ChatHistoryMessage[] = latestVersions(prevMessages).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  const userMessage = retried ?? addMessage(db, threadId, { role: 'user', content: question })
  await opts?.onUserMessage?.(userMessage)

  const timeZone = knownTimeZone(opts?.timeZone)
  const toolCtx = createToolContext(db, thread.notebookId)
  const digest = await buildDigest(db, thread.notebookId, toolCtx.loadSource, {
    lastSeen: thread.lastSeen,
    timeZone,
  })
  const system = buildSystemPrompt(digest.text)
  // Transient Reader/Review context goes to the model only; the stored message keeps raw text.
  const header = opts?.reading
    ? await readingHeaderFor(toolCtx, opts.reading)
    : opts?.review
      ? reviewHeaderFor(db, thread.notebookId, opts.review)
      : null
  const prompt = header ? `${header}\n\n${question}` : question

  const resumeId = thread.providerSession ?? undefined

  // Pass turn metadata to MCP so `save_*` can tag thread/model (corrected below once reported).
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
  if (timeZone) mcpEnv.CORVUS_TIME_ZONE = timeZone
  mcpEnv.CORVUS_TURN_STARTED_AT = turnStartedAt

  async function executeTurn(
    currentResume: string | undefined,
    draft: TurnDraft,
  ): Promise<{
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
          draft.update(text, events, reportedModel)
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

  async function finishTurn(draft: TurnDraft) {
    let result = await executeTurn(resumeId, draft)

    // Retry once via history replay if the resumed provider session expired.
    if (result.sessionNotFound && resumeId) {
      updateThread(db, threadId, { providerSession: null })
      result = await executeTurn(undefined, draft)
    }

    if (result.reportedModel) {
      setArtifactModel(db, threadId, turnStartedAt, result.reportedModel)
    }

    const artifactTitle = autoTitled ? savedArtifactTitle(result.events) : null
    if (artifactTitle) updateThread(db, threadId, { title: titleFromText(artifactTitle) })

    const toolEvents = storedEvents(result.events)
    const outcome = {
      text: result.text,
      events: result.events,
      status: result.status,
      error: result.error,
      model: result.reportedModel,
      effort: selectedEffort,
      fastMode: selectedFastMode,
    }
    // The chat was deleted while the turn ran: there is nothing left to save it to.
    if (!getThread(db, threadId)) return outcome

    const answer = () =>
      addMessage(db, threadId, {
        role: 'assistant',
        content: result.text,
        events: toolEvents.length > 0 ? toolEvents : null,
        model: result.reportedModel ?? null,
        effort: selectedEffort ?? null,
        fastMode: selectedFastMode,
      })

    if (result.status === 'completed') {
      const assistantMessage = draft.settle(answer)
      if (assistantMessage) await opts?.onAssistantMessage?.(assistantMessage)
      updateThread(db, threadId, { lastSeen: digest.heads })
      return {
        text: result.text,
        events: result.events,
        status: 'completed' as const,
        model: result.reportedModel,
        effort: selectedEffort,
        fastMode: selectedFastMode,
      }
    }

    // Keep a stopped or failed turn that wrote text or ran tools (its edits stay undoable from the chat), without advancing `lastSeen`.
    const kept = result.text.length > 0 || toolEvents.some((event) => event.type === 'tool_call')
    const assistantMessage = draft.settle(() => (kept ? answer() : null))
    if (assistantMessage) await opts?.onAssistantMessage?.(assistantMessage)

    return outcome
  }

  const draft = startTurnDraft(db, threadId, {
    effort: selectedEffort,
    fastMode: selectedFastMode,
  })
  try {
    return await finishTurn(draft)
  } finally {
    draft.close()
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
