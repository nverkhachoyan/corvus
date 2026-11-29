import './chat.css'
import type { MessageDto } from '@corvus/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useThreadDetail, useThreads } from '../../api/threads.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { useDraftStore } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { useRoute } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { AssistantMessage } from './AssistantMessage.tsx'
import { ChatEmpty } from './ChatEmpty.tsx'
import { Composer } from './Composer.tsx'
import { LiveAnswer } from './LiveAnswer.tsx'
import {
  hasLiveTurnDraft,
  isTurnStreaming,
  turnAnnouncement,
  turnEvents,
  turnText,
} from './turn.logic.ts'
import { UserMessage } from './UserMessage.tsx'
import { useModelSelection } from './useModelSelection.ts'
import { useStickToBottom } from './useStickToBottom.ts'
import { useTurn } from './useTurn.ts'

function previousUserPrompt(messages: readonly MessageDto[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return messages[i]?.content ?? null
  }
  return null
}

export function ChatView() {
  const route = useRoute()
  const threadId = route.view === 'chat' ? route.threadId : null

  const statusQuery = useStatus()
  const threadsQuery = useThreads()
  const sources = statusQuery.data?.sources ?? []
  const providers = statusQuery.data?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null

  const openRef = useLayoutStore((s) => s.openRef)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const draft = useDraftStore((s) => s.draft)
  const consumeDraft = useDraftStore((s) => s.consume)

  const onSelectRef = useCallback(
    (ref: string) => {
      if (isDirRef(ref)) openFileBrowser(ref)
      else openRef(ref)
    },
    [openFileBrowser, openRef],
  )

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

  const turn = useTurn(threadId, { onSendStart: () => scrollOnSendRef.current() })
  const modelSelection = useModelSelection({
    providers,
    threadId,
    thread: detail?.thread,
    isStreamingFor: turn.isStreamingFor,
  })

  const messages = threadId === null ? turn.pendingMessages : (detail?.messages ?? [])
  const streaming = isTurnStreaming(turn.state)
  const liveText = turnText(turn.state)

  const { scrollContainerRef, endRef, scrollOnSend } = useStickToBottom({
    threadId,
    loadedThreadId: detail?.thread.id ?? null,
    messageCount: messages.length,
    streaming,
    liveText,
    liveEventCount: turnEvents(turn.state).length,
    isStreamingFor: turn.isStreamingFor,
  })
  scrollOnSendRef.current = scrollOnSend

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
    (text: string) =>
      turn.send(text, {
        provider: modelSelection.activeProvider?.id ?? null,
        model: modelSelection.model,
        effort: modelSelection.effort,
        fastMode: modelSelection.fastMode,
      }),
    [
      modelSelection.activeProvider?.id,
      modelSelection.model,
      modelSelection.effort,
      modelSelection.fastMode,
      turn.send,
    ],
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
    if (draft.send && !turn.isBusy()) void handleSend(draft.text)
    else setComposerDraft({ id: draft.id, text: draft.text })
  }, [draft, loading, handleSend, consumeDraft, turn.isBusy])

  const hasLiveDraft = hasLiveTurnDraft(turn.state)
  const canChat = providers.some((p) => p.available)
  const noSources = statusQuery.isFetched && statusError === null && sourceIds.length === 0
  const isEmpty = !loading && !loadError && messages.length === 0 && !hasLiveDraft

  return (
    <section className="chat-view" aria-label="Chat">
      {!isEmpty && <h1 className="sr-only">{threadTitle ?? 'Conversation'}</h1>}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {turnAnnouncement(turn.state)}
      </div>

      <div className="chat-scroll" ref={scrollContainerRef}>
        <div className="chat-column">
          {loading && <StateLine className="chat-state">Loading conversation…</StateLine>}
          {loadError && (
            <StateLine className="chat-state" error onRetry={() => void detailQuery.refetch()}>
              {loadError}
            </StateLine>
          )}
          {isEmpty && (
            <ChatEmpty
              canChat={canChat}
              noSources={noSources}
              streaming={streaming}
              onSelectPrompt={(text) => void handleSend(text)}
            />
          )}
          {messages.map((message, index) =>
            message.role === 'user' ? (
              <UserMessage
                key={message.id}
                message={message}
                streaming={streaming}
                onEdit={handleEditPrompt}
              />
            ) : (
              <AssistantMessage
                key={message.id}
                message={message}
                prevUserPrompt={previousUserPrompt(messages, index)}
                sourceIds={sourceIds}
                providers={providers}
                streaming={streaming}
                onSelectRef={onSelectRef}
                onRegenerate={(prompt) => void handleSend(prompt)}
              />
            ),
          )}
          {hasLiveDraft && (
            <LiveAnswer turnState={turn.state} sourceIds={sourceIds} onSelectRef={onSelectRef} />
          )}
          <div ref={endRef} />
        </div>
      </div>

      <Composer
        streaming={streaming}
        providers={providers}
        statusLoaded={statusQuery.isFetched}
        statusError={statusError}
        selectedProviderId={modelSelection.providerId}
        selectedModel={modelSelection.model}
        selectedEffort={modelSelection.effort}
        fastMode={modelSelection.fastMode}
        onSelectProvider={modelSelection.selectProvider}
        onSelectModel={modelSelection.selectModel}
        onSelectEffort={modelSelection.selectEffort}
        onToggleFastMode={modelSelection.toggleFastMode}
        onSend={handleSend}
        onStop={turn.stop}
        draft={composerDraft}
      />
    </section>
  )
}
