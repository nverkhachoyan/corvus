import { useOpenRef } from '../reader/useOpenRef.ts'
import './chat.css'
import {
  chatRows,
  hasLiveTurnDraft,
  isTurnStreaming,
  turnAnnouncement,
  turnEvents,
  turnMessageId,
  turnTerminal,
  turnText,
  turnWriting,
} from '@corvus/client/turn'
import type { ReadingContext, ReviewContext } from '@corvus/shared/chat'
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
import { useDialogsStore } from '../../state/dialogs.ts'
import { type ChatContext, useDraftStore } from '../../state/draft.ts'
import { navigate, useNotebookId, useRoute } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { AnswerCard, RetryButton } from './AssistantMessage.tsx'
import { ChatEmpty } from './ChatEmpty.tsx'
import { Composer } from './Composer.tsx'
import { contextPrompt, mergeContext } from './context.logic.ts'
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
    onNewChat?: () => void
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
  // The answer version picked in each row (by message id); a row without one shows its latest.
  const [picked, setPicked] = useState<Record<string, number>>({})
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
  const { rows: chatRowList, live: liveKey } = chatRows(messages)
  const lastRow = chatRowList[chatRowList.length - 1]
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
  // A regenerated answer takes the place of the versions before it while it streams, under
  // their key. One that ended with nothing to store leaves them as they were.
  const regenerating = showLive && lastRow?.kind === 'answer' && lastRow.key === liveKey
  const replacing = regenerating && (streaming || liveText.length > 0)

  const regenerate = (key: string, prompt: string) => {
    setPicked(({ [key]: _, ...rest }) => rest)
    void handleSend(prompt, true)
  }

  // One array, so the running turn's card and the stored message that replaces it are siblings
  // under the same key.
  const rows: React.ReactNode[] = []
  for (const row of chatRowList) {
    if (row.kind === 'user') {
      rows.push(
        <UserMessage
          key={row.message.id}
          message={row.message}
          sourceIds={sourceIds}
          streaming={streaming}
          onEdit={handleEditPrompt}
          onSelectRef={onSelectRef}
        />,
      )
      continue
    }
    if (replacing && row === lastRow) continue
    const pickedIndex = row.versions.findIndex((v) => v.id === picked[row.key])
    const index = pickedIndex >= 0 ? pickedIndex : row.versions.length - 1
    const message = row.versions[index]
    if (!message) continue
    const prompt = row.prompt?.content ?? null
    rows.push(
      <AnswerCard
        key={row.key}
        text={message.content}
        events={message.events}
        message={message}
        live={null}
        terminal={message.id === turnMessage ? terminal : null}
        // Regenerating adds a version to the last answer; earlier ones keep theirs.
        prevUserPrompt={row === lastRow ? prompt : null}
        sourceIds={sourceIds}
        providers={providers}
        streaming={streaming}
        onSelectRef={onSelectRef}
        onRegenerate={(text) => regenerate(row.key, text)}
        versions={
          row.versions.length > 1
            ? {
                index,
                count: row.versions.length,
                onSelect: (i) => {
                  const picked = row.versions[i]
                  if (picked) setPicked((prev) => ({ ...prev, [row.key]: picked.id }))
                },
              }
            : null
        }
      />,
    )
  }
  if (showLive) {
    rows.push(
      <AnswerCard
        key={regenerating && !replacing ? `${liveKey}-ended` : liveKey}
        text={liveText}
        events={turnEvents(turn.state)}
        message={null}
        live={{ streaming, threadId, writing: turnWriting(turn.state) }}
        terminal={terminal}
        prevUserPrompt={null}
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
        sources={sources}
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
        onAddContext={(item) => setContext((prev) => mergeContext(prev, [item]))}
        onRemoveContext={(index) => setContext((prev) => prev.filter((_, i) => i !== index))}
        onClearContext={() => setContext([])}
        onNewChat={() =>
          embedded?.onNewChat ? embedded.onNewChat() : navigate({ view: 'chat', threadId: null })
        }
        onOpenSources={() => navigate({ view: 'sources' })}
        onAddSource={() => useDialogsStore.getState().setAddSourceOpen(true)}
      />
    </section>
  )
}
