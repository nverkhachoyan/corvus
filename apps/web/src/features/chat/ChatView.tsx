import { useOpenRef } from '../reader/useOpenRef.ts'
import './chat.css'
import {
  chatRows,
  hasLiveTurnDraft,
  isTurnStreaming,
  storedTurnEnd,
  turnAnnouncement,
  turnEvents,
  turnMessageId,
  turnTerminal,
  turnText,
  turnWriting,
} from '@corvus/client/turn'
import type { ReadingContext, ReviewContext } from '@corvus/shared/chat'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SourceDto } from '@corvus/shared/sources'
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
import {
  restoreUnsentQuestion,
  updateChatDraft,
  useChatDraftContext,
} from '../../state/chatDrafts.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { useDraftStore } from '../../state/draft.ts'
import { navigate, useNotebookId, useRoute } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { AnswerCard, RetryButton } from './AssistantMessage.tsx'
import { createRowHandlers, type RowActions } from './answerCard.logic.ts'
import { ChatEmpty } from './ChatEmpty.tsx'
import { Composer } from './Composer.tsx'
import { chatDraftKey } from './chatDrafts.logic.ts'
import { contextPrompt, mergeContext, splitContextPrompt } from './context.logic.ts'
import { UserMessage } from './UserMessage.tsx'
import { useModelSelection } from './useModelSelection.ts'
import { useTurn } from './useTurn.ts'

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

export type ChatEmbedding = {
  beside: 'book' | 'review'
  threadId: string | null
  onThreadCreated: (threadId: string) => void
  onNewChat?: () => void
  reading: ReadingContext | null
  review: ReviewContext | null
}

const NO_SOURCES: readonly SourceDto[] = []
const NO_PROVIDERS: readonly ProviderDto[] = []

export function ChatView({ embedded }: { embedded?: ChatEmbedding }) {
  const route = useRoute()
  const threadId = embedded ? embedded.threadId : route.view === 'chat' ? route.threadId : null

  const statusQuery = useStatus()
  const notebookId = useNotebookId()
  const notebook = useNotebook(notebookId)
  const setNotebookDefault = useSetNotebookDefault()
  const threadsQuery = useThreads()
  const sources = statusQuery.data?.sources ?? NO_SOURCES
  const providers = statusQuery.data?.providers ?? NO_PROVIDERS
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

  const beside = embedded !== undefined
  const draftKey = chatDraftKey(notebookId, threadId, beside)
  const [context, setContext] = useChatDraftContext(draftKey)
  const [picked, setPicked] = useState<Record<string, number>>({})
  // Stored answers are memoized, so they get stable handlers that act on this render's rows.
  const rowActionsRef = useRef<RowActions | null>(null)
  const [rowHandlers] = useState(() =>
    createRowHandlers(() => {
      if (!rowActionsRef.current) throw new Error('Chat row actions used before render')
      return rowActionsRef.current
    }),
  )
  const turn = useTurn(threadId, {
    onSendStart: () => scrollOnSendRef.current(),
    onThreadCreated: embedded?.onThreadCreated,
    onUnsent: (sentIn, text, error) =>
      restoreUnsentQuestion(chatDraftKey(notebookId, sentIn, beside), text, error),
  })
  // Keep the notebook home header visible on a newly created thread until the user navigates away.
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
  const sendWithContext = useCallback(
    (text: string) => {
      updateChatDraft(draftKey, (draft) => ({ ...draft, context: [], unsent: null }))
      return handleSend(contextPrompt(context, text))
    },
    [handleSend, context, draftKey],
  )

  const handleEditPrompt = useCallback(
    (raw: string) => {
      const parsed = splitContextPrompt(raw)
      if (parsed.context.length > 0) {
        setContext((prev) => mergeContext(prev, parsed.context))
      }
      setComposerDraft({ id: Date.now(), text: parsed.text })
    },
    [setContext],
  )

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
  }, [draft, loading, handleSend, consumeDraft, turn.isBusy, setContext])

  const hasLiveDraft = hasLiveTurnDraft(turn.state)
  // Live and stored cards share one sibling array and key so explorers don't reload when the turn ends.
  const turnMessage = turnMessageId(turn.state)
  const turnStored = turnMessage !== null && messages.some((m) => m.id === turnMessage)
  const showLive = hasLiveDraft && !turnStored
  const terminal = turnTerminal(turn.state)
  const { rows: chatRowList, live: liveKey } = chatRows(messages)
  const lastRow = chatRowList[chatRowList.length - 1]
  const lastMessage = messages[messages.length - 1]
  const unanswered =
    threadId !== null &&
    !streaming &&
    !loading &&
    lastMessage?.role === 'user' &&
    !detail?.thread.running
  const retryLast = unanswered ? () => void handleSend(lastMessage.content, true) : null
  const regenerating = showLive && lastRow?.kind === 'answer' && lastRow.key === liveKey
  const replacing = regenerating && (streaming || liveText.length > 0)

  const regenerate = (key: string, prompt: string) => {
    setPicked(({ [key]: _, ...rest }) => rest)
    void handleSend(prompt, true)
  }
  rowActionsRef.current = {
    regenerate,
    retry: (key) => {
      const row = chatRowList.find((r) => r.kind === 'answer' && r.key === key)
      if (row?.kind === 'answer' && row.prompt) regenerate(key, row.prompt.content)
    },
    pick: (key, i) => {
      const row = chatRowList.find((r) => r.kind === 'answer' && r.key === key)
      const version = row?.kind === 'answer' ? row.versions[i] : undefined
      if (version) setPicked((prev) => ({ ...prev, [key]: version.id }))
    },
  }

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
    const ending = message.id === turnMessage ? terminal : storedTurnEnd(message.events)
    const handlers = rowHandlers(row.key)
    rows.push(
      <AnswerCard
        key={row.key}
        text={message.content}
        events={message.events}
        message={message}
        live={null}
        terminal={ending}
        prevUserPrompt={row === lastRow ? prompt : null}
        sourceIds={sourceIds}
        providers={providers}
        streaming={streaming}
        onSelectRef={onSelectRef}
        onRegenerate={handlers.regenerate}
        onRetry={
          ending !== null && row === lastRow && prompt !== null && !streaming
            ? handlers.retry
            : null
        }
        versions={
          row.versions.length > 1
            ? { index, count: row.versions.length, onSelect: handlers.pick }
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
        savingNotebookDefault={setNotebookDefault.isPending}
        notebookDefaultError={
          setNotebookDefault.error
            ? queryErrorMessage(setNotebookDefault.error, "Couldn't save notebook default.")
            : null
        }
        onSend={(text) => void sendWithContext(text)}
        onStop={turn.stop}
        draftKey={draftKey}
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
