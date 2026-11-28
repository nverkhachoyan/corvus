import type {
  ArtifactKind,
  ChatEvent,
  MessageDto,
  ProviderDto,
  ThreadDto,
  TurnStreamEvent,
} from '@corvus/shared'
import {
  Check,
  Code,
  Compass,
  Copy,
  GraduationCap,
  History,
  ListChecks,
  Pencil,
  RotateCw,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { attachTurn, cancelTurn, createThread, getThread, HttpError, streamTurn } from '../api.ts'
import { Composer } from '../components/Composer.tsx'
import { Hint } from '../components/Hint.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { ToolCalls } from '../components/ToolCalls.tsx'
import { KIND_LABEL, savedArtifacts } from '../lib/artifacts.ts'
import { copyToClipboard } from '../lib/clipboard.ts'
import {
  readModelPrefs,
  resolvePrefsForProvider,
  resolveProvider,
  writeModelPrefs,
} from '../lib/prefs.ts'
import { isParsedRef, splitRefs } from '../lib/refs.ts'

const SUGGESTED_PROMPTS = [
  { text: 'Where am I?', hint: 'Pick up where you left off', Icon: Compass },
  { text: 'What did I do this week?', hint: 'Recent commits and edits', Icon: History },
  { text: 'Review my latest code', hint: 'Feedback on what just changed', Icon: Code },
  {
    text: "Quiz me on this week's work",
    hint: 'A cited quiz on recent material',
    Icon: GraduationCap,
  },
] as const

type ChatViewProps = {
  threadId: string | null
  threadTitle?: string | null
  sourceIds: readonly string[]
  providers: readonly ProviderDto[]
  statusLoaded: boolean
  activeRef: string | null
  onSelectRef: (ref: string) => void
  onThreadCreated: (thread: ThreadDto) => void
  onTurnFinished: () => void
  onThreadTitleChange: (title: string | null) => void
  onOpenArtifact: (artifactId: string) => void
  /** Opens the Generate dialog prefilled with refs from a message. */
  onGenerateFromRef: (kind: ArtifactKind, topic: string) => void
  /** A turn saved a quiz or deck; the library should refresh. */
  onArtifactsChanged: () => void
  /**
   * Text from outside the chat, such as a Generate request or Quiz on a ref. `send` sends it
   * right away; otherwise (or while a turn runs) it fills the composer to edit first.
   */
  draft: ChatDraft | null
  onDraftConsumed: () => void
}

export type ChatDraft = { id: number; text: string; send: boolean }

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
      {saved.map((a) => (
        <button key={a.id} type="button" className="artifact-link" onClick={() => onOpen(a.id)}>
          <span className="label-mono">{KIND_LABEL[a.kind].toUpperCase()}</span>
          <span className="artifact-link-title">{a.title ?? 'Untitled'}</span>
          <span className="artifact-link-open mono">{a.kind === 'quiz' ? 'Take' : 'Review'} →</span>
        </button>
      ))}
    </div>
  )
}

type LiveTurn = {
  streaming: boolean
  text: string
  events: ChatEvent[]
  terminalStatus: 'failed' | 'interrupted' | null
  error: string | null
  model: string | null
}

function formatAssistantTag(
  model: string | null | undefined,
  effort: string | null | undefined,
  fastMode: boolean | undefined,
): string | null {
  const parts: string[] = []
  if (model) parts.push(model)
  if (effort && effort !== 'default') parts.push(effort)
  if (fastMode) parts.push('fast')
  return parts.length > 0 ? parts.join(' · ') : null
}

function detachStream(ref: { current: AbortController | null }): void {
  const controller = ref.current
  ref.current = null
  controller?.abort()
}

const IDLE_LIVE_TURN: LiveTurn = {
  streaming: false,
  text: '',
  events: [],
  terminalStatus: null,
  error: null,
  model: null,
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

export function ChatView({
  threadId,
  threadTitle,
  sourceIds,
  providers,
  statusLoaded,
  activeRef,
  onSelectRef,
  onThreadCreated,
  onTurnFinished,
  onThreadTitleChange,
  onOpenArtifact,
  onGenerateFromRef,
  onArtifactsChanged,
  draft,
  onDraftConsumed,
}: ChatViewProps) {
  const [messages, setMessages] = useState<MessageDto[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [liveTurn, setLiveTurn] = useState<LiveTurn>(IDLE_LIVE_TURN)
  const [completedAnnouncement, setCompletedAnnouncement] = useState(false)
  const initialPrefs = readModelPrefs()
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(initialPrefs.provider)
  const [threadProviderId, setThreadProviderId] = useState<string | null>(null)
  const [selectedModel, setSelectedModel] = useState<string>(initialPrefs.model)
  const [selectedEffort, setSelectedEffort] = useState<string>(initialPrefs.effort)
  const [fastMode, setFastMode] = useState<boolean>(initialPrefs.fastMode)
  const [composerDraft, setComposerDraft] = useState<{ id: number; text: string } | null>(null)

  /** The stream this view is reading. Aborting it only detaches; the server keeps the turn. */
  const streamAbortRef = useRef<AbortController | null>(null)
  /** Thread of the turn being shown, for Stop. */
  const turnThreadIdRef = useRef<string | null>(null)
  /** Set each render; lets the load effect attach without depending on its identity. */
  const attachRef = useRef<(threadId: string) => void>(() => {})
  const justCreatedThreadIdRef = useRef<string | null>(null)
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

  useEffect(() => {
    if (threadId !== null && threadId === justCreatedThreadIdRef.current) {
      justCreatedThreadIdRef.current = null
      return
    }

    // Stop reading the previous thread's stream. Its turn keeps running on the server.
    detachStream(streamAbortRef)
    setLiveTurn(IDLE_LIVE_TURN)
    setCompletedAnnouncement(false)

    if (threadId === null) {
      setMessages([])
      setLoading(false)
      setLoadError(null)
      onThreadTitleChange(null)
      setThreadProviderId(null)
      const saved = readModelPrefs()
      setSelectedProviderId(saved.provider)
      setSelectedModel(saved.model)
      setSelectedEffort(saved.effort)
      setFastMode(saved.fastMode)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)

    getThread(threadId, controller.signal)
      .then((detail) => {
        pendingInitialScrollRef.current = detail.messages.length > 0
        setMessages(detail.messages)
        onThreadTitleChange(detail.thread.title)
        setThreadProviderId(detail.thread.provider)
        setSelectedProviderId(detail.thread.provider)
        setSelectedModel(detail.thread.model ?? 'default')
        setSelectedEffort(detail.thread.effort ?? 'default')
        setFastMode(detail.thread.fastMode ?? false)
        setLoading(false)
        if (detail.thread.running) attachRef.current(threadId)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setMessages([])
        setLoadError(err instanceof Error ? err.message : 'Failed to load conversation')
        setLoading(false)
      })

    return () => controller.abort()
  }, [threadId, onThreadTitleChange])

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

  useEffect(() => {
    return () => detachStream(streamAbortRef)
  }, [])

  useEffect(() => {
    if (!loading && pendingInitialScrollRef.current) {
      pendingInitialScrollRef.current = false
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [loading])

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll after streamed text/tools/messages commit
  useEffect(() => {
    if (liveTurn.streaming || liveTurn.text.length > 0 || messages.length > 0) {
      scrollToBottomIfNear(false)
    }
  }, [
    liveTurn.streaming,
    liveTurn.text,
    liveTurn.events.length,
    messages.length,
    scrollToBottomIfNear,
  ])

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

  const handleStop = useCallback(() => {
    const controller = streamAbortRef.current
    const target = turnThreadIdRef.current
    if (!controller) return
    if (target === null) {
      // The thread is still being created; nothing is running on the server yet.
      controller.abort()
      return
    }
    // The server ends the stream with an interrupted `done` once the turn stops.
    cancelTurn(target)
      .then((result) => {
        if (!result.cancelled) controller.abort()
      })
      .catch(() => controller.abort())
  }, [])

  /**
   * Reads a turn's event stream into the live draft. `optimisticId` is the placeholder user
   * message to replace when the server confirms it. If the view detaches (switches thread),
   * the stream's own abort is ignored rather than shown as an interruption.
   */
  const consumeTurn = useCallback(
    async (
      controller: AbortController,
      read: (onEvent: (event: TurnStreamEvent) => void, signal: AbortSignal) => Promise<void>,
      optimisticId: number | null,
    ) => {
      const isCurrent = () => streamAbortRef.current === controller
      let doneStatus: 'completed' | 'interrupted' | 'failed' | null = null
      let doneError: string | null = null
      let receivedAssistantMessage = false

      try {
        await read((streamEvent) => {
          if (!isCurrent()) return
          if (streamEvent.type === 'user_message') {
            setMessages((prev) => {
              if (optimisticId !== null && prev.some((m) => m.id === optimisticId)) {
                return prev.map((m) => (m.id === optimisticId ? streamEvent.message : m))
              }
              if (prev.some((m) => m.id === streamEvent.message.id)) return prev
              return [...prev, streamEvent.message]
            })
            return
          }

          if (streamEvent.type === 'event') {
            const ev = streamEvent.event
            if (ev.type === 'model') {
              setLiveTurn((prev) => ({ ...prev, model: ev.model }))
            } else if (ev.type === 'text') {
              setLiveTurn((prev) => ({ ...prev, text: prev.text + ev.text }))
            } else if (ev.type === 'tool_call' || ev.type === 'tool_result') {
              setLiveTurn((prev) => ({ ...prev, events: [...prev.events, ev] }))
            } else if (ev.type === 'done') {
              doneStatus = ev.status
              doneError = ev.error ?? null
              if (ev.status === 'failed' || ev.status === 'interrupted') {
                setLiveTurn((prev) => ({
                  ...prev,
                  terminalStatus: ev.status === 'failed' ? 'failed' : 'interrupted',
                  error: ev.error ?? prev.error,
                }))
              }
            }
            return
          }

          if (streamEvent.type === 'assistant_message') {
            receivedAssistantMessage = true
            setMessages((prev) => {
              if (prev.some((m) => m.id === streamEvent.message.id)) {
                return prev
              }
              return [...prev, streamEvent.message]
            })
            setLiveTurn((prev) => ({
              streaming: false,
              text: '',
              events: [],
              terminalStatus:
                doneStatus === 'failed' || doneStatus === 'interrupted'
                  ? doneStatus
                  : prev.terminalStatus,
              error: doneError ?? prev.error,
              model: null,
            }))
            if (doneStatus !== 'failed' && doneStatus !== 'interrupted') {
              setCompletedAnnouncement(true)
            }
            return
          }

          if (streamEvent.type === 'error') {
            setLiveTurn((prev) => ({ ...prev, terminalStatus: 'failed', error: streamEvent.error }))
          }
        }, controller.signal)

        if (isCurrent() && !receivedAssistantMessage) {
          setLiveTurn((prev) => ({ ...prev, streaming: false }))
        }
      } catch (err: unknown) {
        if (!isCurrent()) return
        if (err instanceof DOMException && err.name === 'AbortError') {
          setLiveTurn((prev) => ({
            ...prev,
            streaming: false,
            terminalStatus: 'interrupted',
            error: prev.error ?? 'Stopped by user',
          }))
        } else {
          const message = err instanceof Error ? err.message : 'Request failed'
          setLiveTurn((prev) => ({
            ...prev,
            streaming: false,
            terminalStatus: 'failed',
            error: message,
          }))
        }
      } finally {
        if (isCurrent()) {
          streamAbortRef.current = null
        }
        onTurnFinished()
      }
    },
    [onTurnFinished],
  )

  /** Shows a turn that is already running on the server (e.g. after switching back). */
  const attach = useCallback(
    (target: string) => {
      if (streamAbortRef.current) return
      const controller = new AbortController()
      streamAbortRef.current = controller
      turnThreadIdRef.current = target
      setLiveTurn({ ...IDLE_LIVE_TURN, streaming: true })
      void consumeTurn(
        controller,
        async (onEvent, signal) => {
          try {
            await attachTurn(target, onEvent, signal)
          } catch (err: unknown) {
            if (!(err instanceof HttpError && err.status === 404)) throw err
            // It finished between loading the thread and attaching: show the stored result.
            const detail = await getThread(target, signal)
            if (streamAbortRef.current === controller) setMessages(detail.messages)
          }
        },
        null,
      )
    },
    [consumeTurn],
  )
  attachRef.current = attach

  const handleSend = useCallback(
    async (text: string) => {
      if (streamAbortRef.current) return

      const controller = new AbortController()
      streamAbortRef.current = controller
      turnThreadIdRef.current = threadId

      let activeThreadId = threadId
      const optimisticId = -Date.now()
      const optimisticUserMessage: MessageDto = {
        id: optimisticId,
        threadId: activeThreadId ?? 'pending',
        role: 'user',
        content: text,
        events: [],
        model: null,
        effort: selectedEffort === 'default' ? null : selectedEffort,
        fastMode,
        createdAt: new Date().toISOString(),
      }

      setLoadError(null)
      setCompletedAnnouncement(false)
      setMessages((prev) => [...prev, optimisticUserMessage])
      setLiveTurn({ ...IDLE_LIVE_TURN, streaming: true })
      requestAnimationFrame(() => scrollToBottomIfNear(true))

      await consumeTurn(
        controller,
        async (onEvent, signal) => {
          const activeProvider = resolveProvider(selectedProviderId, providers)
          if (activeThreadId === null) {
            const created = await createThread(
              activeProvider
                ? {
                    provider: activeProvider.id,
                    model: selectedModel,
                    effort: selectedEffort,
                    fastMode,
                  }
                : { model: selectedModel, effort: selectedEffort, fastMode },
            )
            activeThreadId = created.id
            if (signal.aborted) return
            turnThreadIdRef.current = created.id
            justCreatedThreadIdRef.current = created.id
            setThreadProviderId(created.provider)
            onThreadCreated(created)
          }
          if (activeProvider) {
            setThreadProviderId(activeProvider.id)
          }
          await streamTurn(
            activeThreadId,
            {
              text,
              ...(activeProvider ? { provider: activeProvider.id } : {}),
              model: selectedModel,
              effort: selectedEffort,
              fastMode,
            },
            onEvent,
            signal,
          )
        },
        optimisticId,
      )
    },
    [
      threadId,
      providers,
      selectedProviderId,
      selectedModel,
      selectedEffort,
      fastMode,
      onThreadCreated,
      consumeTurn,
      scrollToBottomIfNear,
    ],
  )

  // Take each draft once the thread has loaded: send it, or put it in the composer.
  const consumedDraftIdRef = useRef<number | null>(null)
  useEffect(() => {
    if (!draft || loading || consumedDraftIdRef.current === draft.id) return
    consumedDraftIdRef.current = draft.id
    onDraftConsumed()
    if (draft.send && !streamAbortRef.current) void handleSend(draft.text)
    else setComposerDraft({ id: draft.id, text: draft.text })
  }, [draft, loading, handleSend, onDraftConsumed])

  // Refresh the library as soon as a running turn saves something, not only when it ends.
  const liveSavedCount = savedArtifacts(liveTurn.events).length
  useEffect(() => {
    if (liveSavedCount > 0) onArtifactsChanged()
  }, [liveSavedCount, onArtifactsChanged])

  const hasLiveDraft =
    liveTurn.streaming ||
    liveTurn.text.length > 0 ||
    liveTurn.events.length > 0 ||
    liveTurn.terminalStatus !== null

  const isEmpty = !loading && !loadError && messages.length === 0 && !hasLiveDraft

  const activeProvider = resolveProvider(selectedProviderId, providers)
  const lastAssistantModel =
    [...messages].reverse().find((m) => m.role === 'assistant' && m.model)?.model ?? null
  const showLastReportedModel = threadProviderId === null || activeProvider?.id === threadProviderId
  const currentReportedModel = liveTurn.model ?? (showLastReportedModel ? lastAssistantModel : null)

  const liveAnnouncement = liveTurn.streaming
    ? 'Corvus is answering…'
    : liveTurn.terminalStatus === 'failed'
      ? `Turn failed: ${liveTurn.error ?? 'Unknown error'}`
      : liveTurn.terminalStatus === 'interrupted'
        ? 'Response interrupted'
        : completedAnnouncement
          ? 'Response complete'
          : ''

  return (
    <section className="chat-view" aria-label="Chat">
      {!isEmpty && <h1 className="sr-only">{threadTitle ?? 'Conversation'}</h1>}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <div className="chat-scroll" ref={scrollContainerRef}>
        <div className="chat-column">
          {loading && (
            <div className="chat-state mono" role="status">
              Loading conversation…
            </div>
          )}

          {loadError && (
            <div className="inline-alert inline-alert--error" role="alert">
              <strong>Could not load thread:</strong> {loadError}
            </div>
          )}

          {isEmpty && (
            <div className="chat-empty">
              <p className="label-mono">STUDY NOTEBOOK</p>
              <h1 className="chat-empty-heading">Ask about your repo, notes, or latest work.</h1>
              <p className="chat-empty-body">
                Answers cite files as refs. Click a ref to see the exact lines beside the
                conversation.
              </p>
              <ul className="prompt-grid" aria-label="Suggested prompts">
                {SUGGESTED_PROMPTS.map(({ text, hint, Icon }) => (
                  <li key={text}>
                    <button
                      type="button"
                      className="prompt-card"
                      disabled={liveTurn.streaming}
                      onClick={() => void handleSend(text)}
                    >
                      <Icon size={16} aria-hidden="true" className="prompt-card-icon" />
                      <span className="prompt-card-text">{text}</span>
                      <span className="prompt-card-hint">{hint}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="chat-empty-shortcuts mono">
                <kbd className="kbd">⌘K</kbd> search code, threads &amp; library ·{' '}
                <kbd className="kbd">?</kbd> keyboard shortcuts
              </p>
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
                          disabled={liveTurn.streaming}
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
            const modelTag = formatAssistantTag(message.model, message.effort, message.fastMode)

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
                    <p className="text-muted mono">(no text response)</p>
                  )}
                  <ArtifactLinks events={message.events} onOpen={onOpenArtifact} />
                  <div className="message-footer">
                    {modelTag ? (
                      <div className="message-model-tag mono text-muted">{modelTag}</div>
                    ) : (
                      <span />
                    )}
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
                            onClick={() =>
                              onGenerateFromRef('quiz', citedRefs.slice(0, 6).join(', '))
                            }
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
                            disabled={liveTurn.streaming}
                            onClick={() => void handleSend(prevUserPrompt)}
                          >
                            <RotateCw size={12} aria-hidden="true" />
                          </button>
                        </Hint>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            )
          })}

          {hasLiveDraft && (
            <article className="message-row message-row--assistant">
              <div className="message-card message-card--live">
                <ToolCalls events={liveTurn.events} live={liveTurn.streaming} />

                {liveTurn.text.length > 0 && (
                  <Markdown
                    content={liveTurn.text}
                    sourceIds={sourceIds}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                )}

                <ArtifactLinks events={liveTurn.events} onOpen={onOpenArtifact} />

                {liveTurn.streaming && liveTurn.text.length === 0 && (
                  <div className="streaming-indicator mono">
                    <span className="streaming-dot" aria-hidden="true" />
                    <span>Thinking…</span>
                  </div>
                )}

                {liveTurn.terminalStatus !== null && (
                  <div
                    className={
                      liveTurn.terminalStatus === 'failed'
                        ? 'turn-status turn-status--failed'
                        : 'turn-status turn-status--interrupted'
                    }
                    role={liveTurn.terminalStatus === 'failed' ? 'alert' : 'status'}
                  >
                    <span className="turn-status-label mono">
                      {liveTurn.terminalStatus === 'failed' ? 'FAILED' : 'INTERRUPTED'}
                    </span>
                    {liveTurn.error && <span className="turn-status-error">{liveTurn.error}</span>}
                  </div>
                )}

                {formatAssistantTag(liveTurn.model, selectedEffort, fastMode) && (
                  <div className="message-model-tag mono text-muted">
                    {formatAssistantTag(liveTurn.model, selectedEffort, fastMode)}
                  </div>
                )}
              </div>
            </article>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      <Composer
        streaming={liveTurn.streaming}
        providers={providers}
        statusLoaded={statusLoaded}
        selectedProviderId={selectedProviderId}
        selectedModel={selectedModel}
        selectedEffort={selectedEffort}
        fastMode={fastMode}
        reportedModel={currentReportedModel}
        onSelectProvider={handleSelectProvider}
        onSelectModel={handleSelectModel}
        onSelectEffort={handleSelectEffort}
        onToggleFastMode={handleToggleFastMode}
        onSend={handleSend}
        onStop={handleStop}
        draft={composerDraft}
      />
    </section>
  )
}
