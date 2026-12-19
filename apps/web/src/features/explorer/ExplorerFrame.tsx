import './explorer.css'
import {
  clearMounting,
  DEFAULT_FRAME_HEIGHT,
  type ExplorerCall,
  explorerCalls,
  fixRequest,
  frameHeight,
  hostContextMessage,
  markMounting,
  type PlacedThinking,
  parseFrameMessage,
  readMarkers,
  readTokens,
  splitAnswer,
  tooTallError,
  wrap,
} from '@corvus/client/explorer-frame'
import { expandBareRanges } from '@corvus/client/refs'
import type { ChatEvent } from '@corvus/shared/chat'
import type { ExplorerError, ExplorerReport } from '@corvus/shared/explorers'
import { MessageCircleQuestion, Pin } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import {
  useExplorer,
  useExplorers,
  useReportExplorer,
  useSaveExplorerState,
} from '../../api/explorers.ts'
import { useBookIds } from '../../api/status.ts'
import { useAsidesStore } from '../../state/asides.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { explorerContext } from '../chat/context.logic.ts'
import { RefChip } from '../files/RefChip.tsx'
import { pinPlaces } from '../reader/pin.logic.ts'
import { useOpenRef } from '../reader/useOpenRef.ts'
import { frozenAtLoad } from './frozenExplorers.ts'

const STATE_DEBOUNCE_MS = 500
const LAZY_MARGIN = '100% 0px'

// IntersectionObserver rootMargin only expands its root, so it must target the scroll container.
function scrollRoot(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') return node
  }
  return null
}

type RefProps = {
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

// Explorers still marked as mounting at load froze the previous page.
function frozeLastTime(key: string): boolean {
  return frozenAtLoad(() => {
    const storage = sessionStore()
    return storage ? readMarkers(storage) : []
  }).has(key)
}

function currentScheme(): 'light' | 'dark' {
  return getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'dark' : 'light'
}

function currentTokens(): Record<string, string> {
  const style = getComputedStyle(document.documentElement)
  return readTokens((name) => style.getPropertyValue(name))
}

export function AnswerBody<T extends PlacedThinking>({
  text,
  events,
  thinking = [],
  renderThinking,
  liveThreadId,
  emptyText,
  sourceIds,
  onSelectRef,
}: {
  text: string
  events: readonly ChatEvent[]
  thinking?: readonly T[]
  renderThinking?: (segment: T) => ReactNode
  liveThreadId: string | null
  emptyText?: string
} & RefProps) {
  const activeRef = useLayoutStore((s) => s.fileRef)
  const calls = explorerCalls(events)
  const parts = splitAnswer(text, calls, renderThinking ? thinking : [])
  if (parts.length === 0) {
    return emptyText ? <p className="text-muted-foreground">{emptyText}</p> : null
  }
  // Key text parts by the preceding explorer/thinking segment so streaming doesn't remount them.
  let after = 'start'
  const keyed = parts.map((part) => {
    const own =
      part.kind === 'explorer'
        ? part.call.toolCallId
        : part.kind === 'thinking'
          ? part.segment.key
          : null
    const key = own ?? `text-${after}`
    if (own !== null) after = own
    return { part, key }
  })
  const onlyThinking = parts.every((part) => part.kind === 'thinking')
  return (
    <>
      {keyed.map(({ part, key }) =>
        part.kind === 'text' ? (
          <Markdown
            key={key}
            content={expandBareRanges(part.text, sourceIds)}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        ) : part.kind === 'thinking' ? (
          <Fragment key={key}>{renderThinking?.(part.segment)}</Fragment>
        ) : (
          <ExplorerSlot
            key={key}
            call={part.call}
            later={calls.length - 1 - part.index}
            liveThreadId={liveThreadId}
            sourceIds={sourceIds}
            onSelectRef={onSelectRef}
          />
        ),
      )}
      {onlyThinking && emptyText && <p className="text-muted-foreground">{emptyText}</p>}
    </>
  )
}

function ExplorerSlot({
  call,
  later,
  liveThreadId,
  ...refProps
}: { call: ExplorerCall; later: number; liveThreadId: string | null } & RefProps) {
  if (call.status === 'replaced') {
    return <p className="chat-explorer-failed">“{call.title}” was revised below.</p>
  }
  if (call.status === 'failed') {
    return (
      <p className="chat-explorer-failed">
        {later > 0
          ? `“${call.title}” had errors, so Corvus rebuilt it.`
          : `“${call.title}” had errors and wasn't shown.`}
      </p>
    )
  }
  return <ExplorerFrame call={call} liveThreadId={liveThreadId} pinnable {...refProps} />
}

export function SavedExplorer({
  explorerId,
  pinnable = false,
  hideTitle = false,
  hidePins = false,
  onAsk,
  ...refProps
}: {
  explorerId: string
  pinnable?: boolean
  hideTitle?: boolean
  hidePins?: boolean
  onAsk?: () => void
} & RefProps) {
  const query = useExplorer(explorerId)
  const row = query.data
  if (!row) {
    return (
      <figure className="chat-explorer">
        <div className="chat-explorer-placeholder" style={{ height: DEFAULT_FRAME_HEIGHT }}>
          {query.isError ? (
            <StateLine error onRetry={() => void query.refetch()}>
              Couldn't load this explorer.
            </StateLine>
          ) : (
            <StateLine>Loading explorer…</StateLine>
          )}
        </div>
      </figure>
    )
  }
  const call: ExplorerCall = {
    toolCallId: row.id,
    title: row.title,
    caption: row.caption,
    html: row.html,
    explorerId: row.id,
    cites: row.cites,
    replaces: row.replaces,
    at: null,
    status: 'ok',
  }
  return (
    <ExplorerFrame
      call={call}
      liveThreadId={null}
      pinnable={pinnable}
      hideTitle={hideTitle}
      hidePins={hidePins}
      onAsk={onAsk}
      {...refProps}
    />
  )
}

function ExplorerPins({
  explorerId,
  title,
  caption,
  cites,
  threadId,
  hideExisting = false,
}: {
  explorerId: string
  title: string
  caption: string
  cites: readonly string[]
  threadId: string | null
  hideExisting?: boolean
}) {
  const bookIds = useBookIds()
  const explorers = useExplorers()
  const openPin = useDialogsStore((s) => s.openPin)
  const showAside = useAsidesStore((s) => s.show)
  const openRef = useOpenRef()
  const pins = hideExisting ? [] : (explorers.data?.find((e) => e.id === explorerId)?.pins ?? [])
  const canPin = pinPlaces(cites, bookIds).length > 0
  if (pins.length === 0 && !canPin) return null
  return (
    <div className="chat-explorer-pins">
      {pins.map((pin) => (
        <button
          key={pin.asideId}
          type="button"
          className="chat-explorer-pin chat-explorer-pin--done"
          onClick={() => {
            showAside(pin.asideId)
            openRef(`${pin.bookId}:${pin.file}#${pin.block}`)
          }}
        >
          <Pin size={12} aria-hidden="true" />
          <span>Pinned under {pin.file.split('/').at(-1)}</span>
        </button>
      ))}
      {canPin && (
        <button
          type="button"
          className="chat-explorer-pin"
          onClick={() => openPin({ title, body: caption, refs: cites, explorerId, threadId })}
        >
          <Pin size={12} aria-hidden="true" />
          <span>Pin to book</span>
        </button>
      )}
    </div>
  )
}

type FrameEvents = {
  onSize: (height: number) => void
  onError: (error: ExplorerError) => void
  onReady: (status: ExplorerReport['status'], errors: ExplorerError[]) => void
  onState: (state: unknown) => void
  onContextLost: () => void
}

function ExplorerFrame({
  call,
  liveThreadId,
  pinnable,
  hideTitle = false,
  hidePins = false,
  onAsk,
  sourceIds,
  onSelectRef,
}: {
  call: ExplorerCall
  liveThreadId: string | null
  pinnable: boolean
  hideTitle?: boolean
  hidePins?: boolean
  onAsk?: () => void
} & RefProps) {
  const activeRef = useLayoutStore((s) => s.fileRef)
  const figureRef = useRef<HTMLElement>(null)
  const key = call.explorerId ?? call.toolCallId
  const live = liveThreadId !== null
  const stored = useExplorer(live ? null : call.explorerId)
  const [height, setHeight] = useState(DEFAULT_FRAME_HEIGHT)
  const [result, setResult] = useState<ExplorerReport['status'] | null>(null)
  const [errors, setErrors] = useState<ExplorerError[]>([])
  const [frozen, setFrozen] = useState(() => !live && frozeLastTime(key))
  // Live explorers always mount so the running turn receives its render report.
  const [near, setNear] = useState(live)
  // Chromium caps WebGL at 16 contexts across frames; stay paused until tapped or lazy-remounted to avoid eviction loops.
  const [paused, setPaused] = useState(false)
  if (paused && !near) setPaused(false)
  const reportMutation = useReportExplorer()
  const saveMutation = useSaveExplorerState()

  useEffect(() => {
    if (live) return
    const el = figureRef.current
    if (!el || typeof IntersectionObserver !== 'function') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setNear(entry.isIntersecting)
      },
      { root: scrollRoot(el), rootMargin: LAZY_MARGIN },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [live])

  const explorerId = call.explorerId
  const latestState = useRef<{ state: unknown } | null>(null)
  const pendingState = useRef<{ state: unknown } | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveRef = useRef<() => void>(() => {})
  saveRef.current = () => {
    clearTimeout(saveTimer.current)
    saveTimer.current = undefined
    if (explorerId === null || pendingState.current === null) return
    saveMutation.mutate({ id: explorerId, state: pendingState.current.state })
    pendingState.current = null
  }
  useEffect(() => {
    if (explorerId !== null && pendingState.current !== null) saveRef.current()
  }, [explorerId])
  useEffect(() => () => saveRef.current(), [])

  const reported = useRef(false)
  const tooTall = useRef<number | null>(null)
  const events: FrameEvents = {
    onSize: (h) => {
      setHeight(frameHeight(h))
      if (h > frameHeight(h)) tooTall.current = h
    },
    onError: (error) => setErrors((prev) => (prev.length >= 20 ? prev : [...prev, error])),
    onReady: (frameStatus, frameErrors) => {
      const readyErrors =
        tooTall.current === null ? frameErrors : [...frameErrors, tooTallError(tooTall.current)]
      const status = readyErrors.length > 0 ? 'errors' : frameStatus
      setResult(status)
      if (readyErrors.length > 0) setErrors(readyErrors)
      if (liveThreadId !== null && !reported.current) {
        reported.current = true
        reportMutation.mutate({
          threadId: liveThreadId,
          report: { toolCallId: call.toolCallId, status, errors: readyErrors },
        })
      }
    },
    onContextLost: () => setPaused(true),
    onState: (state) => {
      latestState.current = { state }
      pendingState.current = { state }
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => saveRef.current(), STATE_DEBOUNCE_MS)
    },
  }

  const askAbout = (id: string) => {
    saveRef.current()
    sendToChat('', { send: false, context: [explorerContext(id, call.title)] })
    onAsk?.()
  }
  const askFix = (problem: Parameters<typeof fixRequest>[2]) =>
    sendToChat(fixRequest(call.title, call.explorerId, problem), { send: false })
  const broken = !live && result !== null && result !== 'ok'
  // A frame that has mounted once keeps what it was built from; only a fresh stored one waits.
  const hasMounted = useRef(live)
  if (near) hasMounted.current ||= live || call.explorerId === null || stored.data !== undefined
  const canMount = hasMounted.current
  const row = stored.data
  const cites = row?.cites ?? call.cites
  const note =
    !live && call.explorerId === null
      ? "This explorer wasn't saved, so its state won't be kept."
      : null

  return (
    <figure ref={figureRef} className="chat-explorer">
      {(!hideTitle || (!live && explorerId !== null)) && (
        <figcaption className="chat-explorer-title">
          {!hideTitle && <span className="chat-explorer-title-text">{call.title}</span>}
          {!live && explorerId !== null ? (
            <button
              type="button"
              className="chat-explorer-ask"
              onClick={() => askAbout(explorerId)}
            >
              <MessageCircleQuestion size={13} aria-hidden="true" />
              <span>Ask about this</span>
            </button>
          ) : null}
        </figcaption>
      )}
      {frozen ? (
        <div className="chat-explorer-frozen">
          <p>This explorer froze the page last time, so it didn't start.</p>
          <div className="chat-explorer-actions">
            <button type="button" className="chat-explorer-action" onClick={() => setFrozen(false)}>
              Run it anyway
            </button>
            <button
              type="button"
              className="chat-explorer-action"
              onClick={() => askFix({ kind: 'froze' })}
            >
              Ask Corvus to fix it
            </button>
          </div>
        </div>
      ) : paused ? (
        <div className="chat-explorer-placeholder" style={{ height }}>
          <button type="button" className="chat-explorer-paused" onClick={() => setPaused(false)}>
            Paused to save memory. Reload
          </button>
        </div>
      ) : near && canMount ? (
        <FrameDoc
          markerKey={key}
          title={call.title}
          html={row?.html ?? call.html}
          kitVersion={row?.kitVersion}
          state={latestState.current ? latestState.current.state : (row?.state ?? null)}
          eager={live}
          height={height}
          events={events}
        />
      ) : (
        <div className="chat-explorer-placeholder" style={{ height }}>
          {stored.isError ? (
            <StateLine error onRetry={() => void stored.refetch()}>
              Couldn't load this explorer.
            </StateLine>
          ) : near ? (
            <StateLine>Loading explorer…</StateLine>
          ) : null}
        </div>
      )}
      {call.caption ? (
        <Markdown
          className="chat-explorer-caption"
          content={call.caption}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        />
      ) : null}
      {cites.length > 0 ? (
        <div className="chat-explorer-cites">
          {cites.map((ref) => (
            <RefChip key={ref} refString={ref} active={activeRef === ref} onSelect={onSelectRef} />
          ))}
        </div>
      ) : null}
      {pinnable && !live && explorerId !== null ? (
        <ExplorerPins
          explorerId={explorerId}
          title={call.title}
          caption={row?.caption ?? call.caption}
          cites={cites}
          threadId={row?.threadId ?? null}
          hideExisting={hidePins}
        />
      ) : null}
      {note ? <p className="chat-explorer-note">{note}</p> : null}
      {broken ? (
        <div className="chat-explorer-note chat-explorer-note--error">
          <p>
            {result === 'empty'
              ? 'This explorer drew nothing.'
              : `This explorer hit ${errors.length === 1 ? 'an error' : `${errors.length} errors`}: ${errors[0]?.message ?? ''}`}
          </p>
          <button
            type="button"
            className="chat-explorer-action"
            onClick={() =>
              askFix(result === 'empty' ? { kind: 'empty' } : { kind: 'errors', errors })
            }
          >
            Ask Corvus to fix it
          </button>
        </div>
      ) : null}
    </figure>
  )
}

// Built once per mount so saving state never reloads the sandboxed iframe.
function FrameDoc({
  markerKey,
  title,
  html,
  kitVersion,
  state,
  eager,
  height,
  events,
}: {
  markerKey: string
  title: string
  html: string
  kitVersion: string | undefined
  state: unknown
  eager: boolean
  height: number
  events: FrameEvents
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const eventsRef = useRef(events)
  eventsRef.current = events
  // Fixed at mount: a live frame stays eager after its turn ends.
  const [loading] = useState<'eager' | 'lazy'>(eager ? 'eager' : 'lazy')
  // Once it has reported, a new marker key (the explorer id arriving) must not mark it again.
  const readied = useRef(false)
  const [doc] = useState(
    () =>
      wrap(html, {
        origin: window.location.origin,
        kitVersion,
        scheme: currentScheme(),
        tokens: currentTokens(),
        state,
      }).doc,
  )

  // Marked until the first report, so a freeze is noticed after the reload it causes.
  useEffect(() => {
    const storage = sessionStore()
    if (storage && !readied.current) markMounting(storage, markerKey)
    return () => {
      if (storage) clearMounting(storage, markerKey)
    }
  }, [markerKey])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Sandboxed iframe has an opaque "null" origin; verify sender via contentWindow identity.
      if (event.source === null || event.source !== frameRef.current?.contentWindow) return
      const message = parseFrameMessage(event.data)
      if (!message) return
      const handlers = eventsRef.current
      switch (message.method) {
        case 'size':
          handlers.onSize(message.height)
          break
        case 'error':
          handlers.onError(message.error)
          break
        case 'ready': {
          readied.current = true
          const storage = sessionStore()
          if (storage) clearMounting(storage, markerKey)
          handlers.onReady(message.status, message.errors)
          break
        }
        case 'state':
          handlers.onState(message.state)
          break
        case 'ask':
          sendToChat(message.text, { send: false })
          break
        case 'contextLost':
          handlers.onContextLost()
          break
        case 'initialized':
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [markerKey])

  useEffect(() => {
    const post = () => {
      frameRef.current?.contentWindow?.postMessage(
        hostContextMessage(currentScheme(), currentTokens()),
        '*',
      )
    }
    const observer = new MutationObserver(post)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', post)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', post)
    }
  }, [])

  return (
    <iframe
      ref={frameRef}
      className="chat-explorer-frame"
      title={title}
      sandbox="allow-scripts"
      srcDoc={doc}
      allow=""
      referrerPolicy="no-referrer"
      loading={loading}
      style={{ height }}
    />
  )
}
