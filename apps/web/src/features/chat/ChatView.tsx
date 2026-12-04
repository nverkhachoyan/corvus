import { useOpenRef } from '../reader/useOpenRef.ts'
import './chat.css'
import type { MessageDto, ReadingContext, ReviewContext } from '@corvus/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { useNotebook } from '../../api/notebooks.ts'
import { useSetNotebookDefault } from '../../api/settings.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useThreadDetail, useThreads } from '../../api/threads.ts'
import { type ChatContext, useDraftStore } from '../../state/draft.ts'
import { useNotebookId, useRoute } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { AnswerCard, RetryButton } from './AssistantMessage.tsx'
import { ChatEmpty } from './ChatEmpty.tsx'
import { Composer } from './Composer.tsx'
import { contextPrompt, mergeContext } from './context.logic.ts'
import {
  answerKeys,
  hasLiveTurnDraft,
  isTurnStreaming,
  turnAnnouncement,
  turnEvents,
  turnMessageId,
  turnTerminal,
  turnText,
  turnWriting,
} from './turn.logic.ts'
import { UserMessage } from './UserMessage.tsx'
import { useModelSelection } from './useModelSelection.ts'
import { useTurn } from './useTurn.ts'

/** Bridges `onSendStart` into `StickToBottom`'s context so sending always scrolls to the bottom. */
function ConversationScrollBinder({
  scrollOnSendRef,
}: {
  scrollOnSendRef: React.RefObject<() => void>
}) {
  const { scrollToBottom } = useStickToBottomContext()
  scrollOnSendRef.current = () => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    void scrollToBottom({ animation: reducedMotion ? 'instant' : 'smooth' })
  }
  return null
}

/** After a question whose turn ended without saving an answer. */
function UnansweredRow({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="turn-status turn-status--unanswered">
      <span>No answer was saved for this question.</span>
      <RetryButton onRetry={onRetry} />
    </div>
  )
}

function composerPlaceholder(beside: 'book' | 'review' | undefined): string {
  if (beside === 'book') return 'Ask about this section…'
  if (beside === 'review') return 'Ask about this question…'
  return 'Ask about your notebook…'
}

function previousUserPrompt(messages: readonly MessageDto[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return messages[i]?.content ?? null
  }
  return null
}

/**
 * A chat: the Chat view's, from the route, or `embedded` in the companion beside the Reader and
 * Review (M16, M18), which keeps its own thread and is told when a new one is created.
 */
export function ChatView({
  embedded,
}: {
  embedded?: {
    /** The view it sits beside. */
    beside: 'book' | 'review'
    threadId: string | null
    onThreadCreated: (threadId: string) => void
    /** What the Reader has open beside it, sent with each turn (M17). */
    reading: ReadingContext | null
    /** What Review has on screen beside it, sent with each turn (M18). */
    review: ReviewContext | null
  }
}) {
  const route = useRoute()
  const threadId = embedded ? embedded.threadId : route.view === 'chat' ? route.threadId : null

  const statusQuery = useStatus()
  const notebookId = useNotebookId()
  const notebook = useNotebook(notebookId)
  const setNotebookDefault = useSetNotebookDefault()
  const threadsQuery = useThreads()
  const sources = statusQuery.data?.sources ?? []
  const providers = statusQuery.data?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null

  const onSelectRef = useOpenRef()
  const draft = useDraftStore((s) => s.draft)
  const consumeDraft = useDraftStore((s) => s.consume)

  const detailQuery = useThreadDetail(threadId)
  const detail = detailQuery.data
  const listedThread = threadId ? threadsQuery.data?.find((t) => t.id === threadId) : undefined
  const threadTitle = threadId
    ? (detail?.thread.title ?? (listedThread ? listedThread.title?.trim() || 'Untitled' : ''))
    : null
  const loading = threadId !== null && detailQuery.isPending
  const loadError =
    threadId !== null && detailQuery.error
      ? queryErrorMessage(detailQuery.error, "Couldn't load this chat.")
      : null

  const [composerDraft, setComposerDraft] = useState<{ id: number; text: string } | null>(null)
  const scrollOnSendRef = useRef<() => void>(() => {})

  const [context, setContext] = useState<ChatContext[]>([])
  const turn = useTurn(threadId, {
    onSendStart: () => scrollOnSendRef.current(),
    onThreadCreated: embedded?.onThreadCreated,
  })
  // The notebook home tops a new chat (M20). Once its first message creates the thread, the
  // header stays above that thread for as long as this view shows it; saved chats opened later
  // never show it.
  const [homeThread, setHomeThread] = useState<string | null>(null)
  const [prevThreadId, setPrevThreadId] = useState(threadId)
  if (prevThreadId !== threadId) {
    setPrevThreadId(threadId)
    setHomeThread(prevThreadId === null && threadId !== null && turn.isBusy() ? threadId : null)
  }
  const showHome = !embedded && (threadId === null || threadId === homeThread)

  const modelSelection = useModelSelection({
    providers,
    defaultModel: statusQuery.data?.defaultModel ?? null,
    threadId,
    thread: detail?.thread,
    isStreamingFor: turn.isStreamingFor,
  })

  const messages = threadId === null ? turn.pendingMessages : (detail?.messages ?? [])
  const streaming = isTurnStreaming(turn.state)
  const liveText = turnText(turn.state)

  const attachRef = useRef(turn.attach)
  attachRef.current = turn.attach
  useEffect(() => {
    if (
      threadId !== null &&
      detail?.thread.id === threadId &&
      detail.thread.running &&
      !turn.isBusy()
    ) {
      attachRef.current(threadId)
    }
  }, [threadId, detail, turn.isBusy])

  const handleSend = useCallback(
    (text: string, retry = false) =>
      turn.send(text, {
        retry,
        provider: modelSelection.activeProvider?.id ?? null,
        model: modelSelection.model,
        effort: modelSelection.effort,
        fastMode: modelSelection.fastMode,
        reading: embedded?.reading ?? null,
        review: embedded?.review ?? null,
      }),
    [
      embedded?.reading,
      embedded?.review,
      modelSelection.activeProvider?.id,
      modelSelection.model,
      modelSelection.effort,
      modelSelection.fastMode,
      turn.send,
    ],
  )
  // The composer's question goes with its passages, which then clear.
  const sendWithContext = useCallback(
    (text: string) => {
      setContext([])
      return handleSend(contextPrompt(context, text))
    },
    [handleSend, context],
  )

  const handleEditPrompt = useCallback((text: string) => {
    setComposerDraft({ id: Date.now(), text })
  }, [])

  // Take each draft once the thread has loaded: send it, or put it in the composer.
  const consumedDraftIdRef = useRef<number | null>(null)
  useEffect(() => {
    if (!draft || loading || consumedDraftIdRef.current === draft.id) return
    consumedDraftIdRef.current = draft.id
    consumeDraft()
    if (draft.send && !turn.isBusy()) {
      void handleSend(contextPrompt(draft.context, draft.text))
    } else {
      setContext((prev) => mergeContext(prev, draft.context))
      setComposerDraft({ id: draft.id, text: draft.text })
    }
  }, [draft, loading, handleSend, consumeDraft, turn.isBusy])

  const hasLiveDraft = hasLiveTurnDraft(turn.state)
  // A finished turn shows as its stored message once that is in the thread; until then, as the
  // live answer. Both use the same key and component, so its explorers don't reload.
  const turnMessage = turnMessageId(turn.state)
  const turnStored = turnMessage !== null && messages.some((m) => m.id === turnMessage)
  const showLive = hasLiveDraft && !turnStored
  const terminal = turnTerminal(turn.state)
  const keys = answerKeys(messages)
  const lastUserIndex = messages.findLastIndex((m) => m.role === 'user')
  // A question left without an answer (its turn failed or was stopped before any text) can be
  // asked again in place, without storing it twice.
  const lastMessage = messages[messages.length - 1]
  const unanswered =
    threadId !== null &&
    !streaming &&
    !loading &&
    lastMessage?.role === 'user' &&
    !detail?.thread.running
  const retryLast = unanswered ? () => void handleSend(lastMessage.content, true) : null

  // One array, so the running turn's card and the stored message that replaces it are siblings
  // under the same key.
  const rows = messages.map((message, index) =>
    message.role === 'user' ? (
      <UserMessage
        key={message.id}
        message={message}
        streaming={streaming}
        onEdit={handleEditPrompt}
        onSelectRef={onSelectRef}
      />
    ) : (
      <AnswerCard
        key={keys.stored.get(message.id) ?? `message-${message.id}`}
        text={message.content}
        events={message.events}
        message={message}
        live={null}
        terminal={message.id === turnMessage ? terminal : null}
        prevUserPrompt={previousUserPrompt(messages, index)}
        sourceIds={sourceIds}
        providers={providers}
        streaming={streaming}
        onSelectRef={onSelectRef}
        onRegenerate={(prompt) => void handleSend(prompt)}
      />
    ),
  )
  if (showLive) {
    rows.push(
      <AnswerCard
        key={keys.live}
        text={liveText}
        events={turnEvents(turn.state)}
        message={null}
        live={{ streaming, threadId, writing: turnWriting(turn.state) }}
        terminal={terminal}
        prevUserPrompt={messages[lastUserIndex]?.content ?? null}
        sourceIds={sourceIds}
        providers={providers}
        streaming={streaming}
        onSelectRef={onSelectRef}
        onRegenerate={(prompt) => void handleSend(prompt)}
        onRetry={retryLast}
      />,
    )
  } else if (retryLast) {
    rows.push(<UnansweredRow key="unanswered" onRetry={retryLast} />)
  }
  const canChat = providers.some((p) => p.available)
  const noSources = statusQuery.isFetched && statusError === null && sourceIds.length === 0
  const isEmpty = !loading && !loadError && messages.length === 0 && !hasLiveDraft

  return (
    <section className="chat-view" aria-label="Chat">
      {!isEmpty && <h1 className="sr-only">{threadTitle ?? 'Chat'}</h1>}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {turnAnnouncement(turn.state)}
      </div>

      <Conversation>
        <ConversationScrollBinder scrollOnSendRef={scrollOnSendRef} />
        <ConversationContent scrollClassName="chat-scroll" className="chat-column">
          {loading && <StateLine className="chat-state">Loading chat…</StateLine>}
          {loadError && (
            <StateLine className="chat-state" error onRetry={() => void detailQuery.refetch()}>
              {loadError}
            </StateLine>
          )}
          {(isEmpty || (showHome && !loading && !loadError)) && (
            <ChatEmpty
              home={showHome}
              notebook={notebook}
              started={!isEmpty}
              sources={sources}
              inReader={embedded?.beside === 'book'}
              canChat={canChat}
              noSources={noSources}
              streaming={streaming}
              onSelectPrompt={(text) => void handleSend(text)}
            />
          )}
          {rows}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      <Composer
        streaming={streaming}
        focusOnMount={embedded === undefined}
        placeholder={composerPlaceholder(embedded?.beside)}
        providers={providers}
        statusLoaded={statusQuery.isFetched}
        statusError={statusError}
        choice={modelSelection.choice}
        onChoose={modelSelection.choose}
        notebookDefault={notebook?.defaultModel ?? null}
        onMakeNotebookDefault={(choice) =>
          setNotebookDefault.mutate({ id: notebookId, defaultModel: choice })
        }
        onSend={(text) => void sendWithContext(text)}
        onStop={turn.stop}
        draft={composerDraft}
        context={context}
        onRemoveContext={(index) => setContext((prev) => prev.filter((_, i) => i !== index))}
      />
    </section>
  )
}
