import type { ChatEvent, ProviderDto } from '@corvus/shared'
import { Check, Copy, Layers, ListChecks, Pencil, RotateCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useThreadDetail, useThreads } from '../../api/threads.ts'
import { savedArtifacts } from '../../lib/artifacts.ts'
import { copyToClipboard } from '../../lib/clipboard.ts'
import {
  modelNameForId,
  readModelPrefs,
  resolvePrefsForProvider,
  resolveProvider,
  writeModelPrefs,
} from '../../lib/prefs.ts'
import { isParsedRef, splitRefs } from '../../lib/refs.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { useDraftStore } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { navigate, useRoute } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { Composer } from './Composer.tsx'
import { ToolCalls } from './ToolCalls.tsx'
import {
  hasLiveTurnDraft,
  isTurnStreaming,
  turnAnnouncement,
  turnEvents,
  turnTerminal,
  turnText,
} from './turn.logic.ts'
import { useTurn } from './useTurn.ts'

const SUGGESTED_PROMPTS = [
  'Where am I?',
  'What did I do this week?',
  'Review my latest code',
  "Quiz me on this week's work",
] as const

function ArtifactLinks({
  events,
  onOpen,
}: {
  events: readonly ChatEvent[]
  onOpen: (artifactId: string) => void
}) {
  const saved = savedArtifacts(events)
  if (saved.length === 0) return null
  return (
    <div className="artifact-links">
      {saved.map((a) => {
        const Icon = a.kind === 'quiz' ? ListChecks : Layers
        return (
          <button key={a.id} type="button" className="artifact-link" onClick={() => onOpen(a.id)}>
            <Icon size={16} aria-hidden="true" className="artifact-link-icon" />
            <span className="artifact-link-title">{a.title ?? 'Untitled'}</span>
            <span className="artifact-link-open">{a.kind === 'quiz' ? 'Take quiz' : 'Study'}</span>
          </button>
        )
      })}
    </div>
  )
}

function formatAssistantTag(
  model: string | null | undefined,
  effort: string | null | undefined,
  fastMode: boolean | undefined,
  providers: readonly ProviderDto[],
): string | null {
  const parts: string[] = []
  if (model) parts.push(modelNameForId(model, providers))
  if (effort && effort !== 'default') parts.push(effort)
  if (fastMode) parts.push('fast')
  return parts.length > 0 ? parts.join(' · ') : null
}

function extractCitedRefs(content: string, sourceIds: readonly string[]): string[] {
  if (sourceIds.length === 0 || content.length === 0) return []
  const seen = new Set<string>()
  const refs: string[] = []
  for (const seg of splitRefs(content, sourceIds)) {
    if (isParsedRef(seg) && !seen.has(seg.ref)) {
      seen.add(seg.ref)
      refs.push(seg.ref)
    }
  }
  return refs
}

function CopyActionButton({ text, label = 'Copy message' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  async function handleClick(): Promise<void> {
    if (!(await copyToClipboard(text))) return
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Hint label={copied ? 'Copied' : label} side="top">
      <button
        type="button"
        className="msg-action-btn"
        aria-label={copied ? 'Copied' : label}
        onClick={() => void handleClick()}
      >
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      </button>
    </Hint>
  )
}

export function ChatView() {
  const route = useRoute()
  const threadId = route.view === 'chat' ? route.threadId : null

  const statusQuery = useStatus()
  const threadsQuery = useThreads()
  const sources = statusQuery.data?.sources ?? []
  const providers = statusQuery.data?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])
  const statusLoaded = statusQuery.isFetched
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null

  const activeRef = useLayoutStore((s) => s.fileRef)
  const openRef = useLayoutStore((s) => s.openRef)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const draft = useDraftStore((s) => s.draft)
  const consumeDraft = useDraftStore((s) => s.consume)

  const onSelectRef = useCallback(
    (ref: string) => {
      if (isDirRef(ref)) openFileBrowser(ref)
      else openRef(ref)
    },
    [openFileBrowser, openRef],
  )

  const onOpenArtifact = useCallback((artifactId: string) => {
    navigate({ view: 'review', artifactId })
  }, [])

  const detailQuery = useThreadDetail(threadId)
  const listedThread = threadId ? threadsQuery.data?.find((t) => t.id === threadId) : undefined
  const threadTitle = threadId
    ? (detailQuery.data?.thread.title ??
      (listedThread ? listedThread.title?.trim() || 'Untitled' : ''))
    : null
  const loading = threadId !== null && detailQuery.isPending
  const loadError =
    threadId !== null && detailQuery.error
      ? queryErrorMessage(detailQuery.error, "Couldn't load this chat.")
      : null

  const initialPrefs = readModelPrefs()
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(initialPrefs.provider)
  const [selectedModel, setSelectedModel] = useState<string>(initialPrefs.model)
  const [selectedEffort, setSelectedEffort] = useState<string>(initialPrefs.effort)
  const [fastMode, setFastMode] = useState<boolean>(initialPrefs.fastMode)
  const [composerDraft, setComposerDraft] = useState<{ id: number; text: string } | null>(null)

  const syncedThreadIdRef = useRef<string | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const pendingInitialScrollRef = useRef(false)

  const scrollToBottomIfNear = useCallback((force: boolean) => {
    const container = scrollContainerRef.current
    if (!container) return
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    if (force || distanceFromBottom < 180) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      messagesEndRef.current?.scrollIntoView({
        behavior: force && !reducedMotion ? 'smooth' : 'auto',
      })
    }
  }, [])

  const turn = useTurn(threadId, {
    onSendStart: () => requestAnimationFrame(() => scrollToBottomIfNear(true)),
  })
  const messages = threadId === null ? turn.pendingMessages : (detailQuery.data?.messages ?? [])
  const streaming = isTurnStreaming(turn.state)
  const liveText = turnText(turn.state)
  const liveEvents = turnEvents(turn.state)
  const terminal = turnTerminal(turn.state)

  const attachRef = useRef(turn.attach)
  attachRef.current = turn.attach

  useEffect(() => {
    // Switching into the thread we just created keeps the active stream intact.
    if (turn.isStreamingFor(threadId)) {
      syncedThreadIdRef.current = threadId
      return
    }

    syncedThreadIdRef.current = null

    if (threadId === null) {
      const saved = readModelPrefs()
      setSelectedProviderId(saved.provider)
      setSelectedModel(saved.model)
      setSelectedEffort(saved.effort)
      setFastMode(saved.fastMode)
      return
    }

    pendingInitialScrollRef.current = true
  }, [threadId, turn.isStreamingFor])

  // Sync saved model prefs, initial scroll, and running-turn attach from query data.
  const detail = detailQuery.data
  useEffect(() => {
    if (threadId === null || !detail || detail.thread.id !== threadId) return
    if (syncedThreadIdRef.current !== threadId) {
      syncedThreadIdRef.current = threadId
      setSelectedProviderId(detail.thread.provider)
      setSelectedModel(detail.thread.model ?? 'default')
      setSelectedEffort(detail.thread.effort ?? 'default')
      setFastMode(detail.thread.fastMode ?? false)
      if (detail.messages.length > 0 && pendingInitialScrollRef.current) {
        pendingInitialScrollRef.current = false
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
      }
    }
    if (detail.thread.running && !turn.isBusy()) {
      attachRef.current(threadId)
    }
  }, [threadId, detail, turn.isBusy])

  // Clamp sticky provider & model prefs once providers finish loading.
  useEffect(() => {
    if (providers.length === 0) return
    const activeProvider = resolveProvider(selectedProviderId, providers)
    const resolved = resolvePrefsForProvider(
      { provider: selectedProviderId, model: selectedModel, effort: selectedEffort, fastMode },
      activeProvider,
    )
    if (resolved.provider !== selectedProviderId) setSelectedProviderId(resolved.provider)
    if (resolved.model !== selectedModel) setSelectedModel(resolved.model)
    if (resolved.effort !== selectedEffort) setSelectedEffort(resolved.effort)
    if (resolved.fastMode !== fastMode) setFastMode(resolved.fastMode)
  }, [providers, selectedProviderId, selectedModel, selectedEffort, fastMode])

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll after streamed text/tools/messages commit
  useEffect(() => {
    if (streaming || liveText.length > 0 || messages.length > 0) {
      scrollToBottomIfNear(false)
    }
  }, [streaming, liveText, liveEvents.length, messages.length, scrollToBottomIfNear])

  const handleSelectProvider = useCallback(
    (newProviderId: string) => {
      const nextProvider = providers.find((p) => p.id === newProviderId && p.available) ?? null
      if (!nextProvider) return
      const resolved = resolvePrefsForProvider(
        {
          provider: nextProvider.id,
          model: 'default',
          effort: selectedEffort,
          fastMode,
        },
        nextProvider,
      )
      setSelectedProviderId(nextProvider.id)
      setSelectedModel(resolved.model)
      setSelectedEffort(resolved.effort)
      setFastMode(resolved.fastMode)
      writeModelPrefs(resolved)
    },
    [providers, selectedEffort, fastMode],
  )

  const handleSelectModel = useCallback(
    (newModelId: string) => {
      const activeProvider = resolveProvider(selectedProviderId, providers)
      const newModel = activeProvider?.models.find((m) => m.id === newModelId)
      const nextEffort =
        selectedEffort !== 'default' && !newModel?.efforts?.includes(selectedEffort)
          ? 'default'
          : selectedEffort
      const nextFast = newModel?.fastMode && !activeProvider?.fastModeUnavailable ? fastMode : false
      setSelectedModel(newModelId)
      setSelectedEffort(nextEffort)
      setFastMode(nextFast)
      writeModelPrefs({
        provider: activeProvider?.id ?? selectedProviderId,
        model: newModelId,
        effort: nextEffort,
        fastMode: nextFast,
      })
    },
    [providers, selectedProviderId, selectedEffort, fastMode],
  )

  const handleSelectEffort = useCallback(
    (nextEffort: string) => {
      setSelectedEffort(nextEffort)
      writeModelPrefs({
        provider: selectedProviderId,
        model: selectedModel,
        effort: nextEffort,
        fastMode,
      })
    },
    [selectedProviderId, selectedModel, fastMode],
  )

  const handleToggleFastMode = useCallback(() => {
    setFastMode((prev) => {
      const next = !prev
      writeModelPrefs({
        provider: selectedProviderId,
        model: selectedModel,
        effort: selectedEffort,
        fastMode: next,
      })
      return next
    })
  }, [selectedProviderId, selectedModel, selectedEffort])

  const handleSend = useCallback(
    (text: string) => {
      const activeProvider = resolveProvider(selectedProviderId, providers)
      return turn.send(text, {
        provider: activeProvider?.id ?? null,
        model: selectedModel,
        effort: selectedEffort,
        fastMode,
      })
    },
    [providers, selectedProviderId, selectedModel, selectedEffort, fastMode, turn.send],
  )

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
  const noSources = statusLoaded && statusError === null && sourceIds.length === 0
  const isEmpty = !loading && !loadError && messages.length === 0 && !hasLiveDraft

  const liveAnnouncement = turnAnnouncement(turn.state)

  return (
    <section className="chat-view" aria-label="Chat">
      {!isEmpty && <h1 className="sr-only">{threadTitle ?? 'Conversation'}</h1>}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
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
            <div className="chat-empty">
              <h1 className="chat-empty-heading">Ask about your repo, notes, or latest work.</h1>
              {noSources && (
                <p className="chat-empty-note">
                  No sources yet. <a href="#/sources">Add one</a> so Corvus has something to read.
                </p>
              )}
              {canChat && !noSources && (
                <ul className="prompt-list" aria-label="Suggested prompts">
                  {SUGGESTED_PROMPTS.map((text) => (
                    <li key={text}>
                      <button
                        type="button"
                        className="prompt-chip"
                        disabled={streaming}
                        onClick={() => void handleSend(text)}
                      >
                        {text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {messages.map((message, index) => {
            if (message.role === 'user') {
              return (
                <div key={message.id} className="message-row message-row--user">
                  <div className="message-user-wrap">
                    <div className="message-bubble message-bubble--user">{message.content}</div>
                    <div className="message-actions message-actions--user">
                      <CopyActionButton text={message.content} label="Copy prompt" />
                      <Hint label="Edit in composer" side="top">
                        <button
                          type="button"
                          className="msg-action-btn"
                          aria-label="Edit prompt in composer"
                          disabled={streaming}
                          onClick={() =>
                            setComposerDraft({ id: Date.now(), text: message.content })
                          }
                        >
                          <Pencil size={12} aria-hidden="true" />
                        </button>
                      </Hint>
                    </div>
                  </div>
                </div>
              )
            }

            const prevUserPrompt = (() => {
              for (let i = index - 1; i >= 0; i -= 1) {
                const m = messages[i]
                if (m?.role === 'user') return m.content
              }
              return null
            })()
            const citedRefs = extractCitedRefs(message.content, sourceIds)
            const modelTag = formatAssistantTag(
              message.model,
              message.effort,
              message.fastMode,
              providers,
            )

            return (
              <article key={message.id} className="message-row message-row--assistant">
                <div className="message-card">
                  <ToolCalls events={message.events} live={false} />
                  {message.content.length > 0 ? (
                    <Markdown
                      content={message.content}
                      sourceIds={sourceIds}
                      activeRef={activeRef}
                      onSelectRef={onSelectRef}
                    />
                  ) : (
                    <p className="text-muted">No text in this answer.</p>
                  )}
                  <ArtifactLinks events={message.events} onOpen={onOpenArtifact} />
                  <div className="message-footer">
                    <div className="message-actions">
                      {message.content.length > 0 && (
                        <CopyActionButton text={message.content} label="Copy response" />
                      )}
                      {citedRefs.length > 0 && (
                        <Hint label="Quiz on cited refs" side="top">
                          <button
                            type="button"
                            className="msg-action-btn msg-action-btn--labeled"
                            aria-label="Quiz on cited refs"
                            onClick={() => openGenerate('quiz', citedRefs.slice(0, 6).join(', '))}
                          >
                            <ListChecks size={12} aria-hidden="true" />
                            <span>Quiz</span>
                          </button>
                        </Hint>
                      )}
                      {prevUserPrompt && (
                        <Hint label="Regenerate response" side="top">
                          <button
                            type="button"
                            className="msg-action-btn"
                            aria-label="Regenerate response"
                            disabled={streaming}
                            onClick={() => void handleSend(prevUserPrompt)}
                          >
                            <RotateCw size={12} aria-hidden="true" />
                          </button>
                        </Hint>
                      )}
                      {modelTag && <span className="message-model-tag">{modelTag}</span>}
                    </div>
                  </div>
                </div>
              </article>
            )
          })}

          {hasLiveDraft && (
            <article className="message-row message-row--assistant">
              <div className="message-card message-card--live">
                <ToolCalls events={liveEvents} live={streaming} />

                {liveText.length > 0 && (
                  <Markdown
                    content={liveText}
                    sourceIds={sourceIds}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                )}

                <ArtifactLinks events={liveEvents} onOpen={onOpenArtifact} />

                {streaming && liveText.length === 0 && (
                  <div className="streaming-indicator">
                    <span className="streaming-dot" aria-hidden="true" />
                    <span>Thinking…</span>
                  </div>
                )}

                {terminal !== null && (
                  <div
                    className={
                      terminal.status === 'failed'
                        ? 'turn-status turn-status--failed'
                        : 'turn-status turn-status--interrupted'
                    }
                    role={terminal.status === 'failed' ? 'alert' : 'status'}
                  >
                    {terminal.status === 'failed'
                      ? `Failed${terminal.error ? `: ${terminal.error}` : ''}`
                      : 'Stopped'}
                  </div>
                )}
              </div>
            </article>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      <Composer
        streaming={streaming}
        providers={providers}
        statusLoaded={statusLoaded}
        statusError={statusError}
        selectedProviderId={selectedProviderId}
        selectedModel={selectedModel}
        selectedEffort={selectedEffort}
        fastMode={fastMode}
        onSelectProvider={handleSelectProvider}
        onSelectModel={handleSelectModel}
        onSelectEffort={handleSelectEffort}
        onToggleFastMode={handleToggleFastMode}
        onSend={handleSend}
        onStop={turn.stop}
        draft={composerDraft}
      />
    </section>
  )
}
