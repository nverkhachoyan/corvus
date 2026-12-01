import './explorer.css'
import type { ChatEvent, ExplorerError, ExplorerReport } from '@corvus/shared'
import { useEffect, useRef, useState } from 'react'
import { useExplorer, useReportExplorer, useSaveExplorerState } from '../../../api/explorers.ts'
import { useLayoutStore } from '../../../state/layout.ts'
import { Markdown } from '../../../ui/Markdown.tsx'
import {
  clampHeight,
  DEFAULT_FRAME_HEIGHT,
  type ExplorerCall,
  explorerCalls,
  parseFrameMessage,
  readTokens,
  wrap,
} from './explorerFrame.logic.ts'

const STATE_DEBOUNCE_MS = 500

type RefProps = {
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}

/**
 * The built explorers of one answer (ADR-0015), after its text. `threadId` is set while the
 * turn runs: each explorer then reports how it rendered, which render_explorer is waiting for.
 */
export function ChatExplorers({
  events,
  liveThreadId,
  ...refProps
}: { events: readonly ChatEvent[]; liveThreadId: string | null } & RefProps) {
  const calls = explorerCalls(events)
  if (calls.length === 0) return null
  return (
    <div className="chat-explorers">
      {calls.map((call, index) =>
        call.status === 'failed' ? (
          <p key={call.toolCallId} className="chat-explorer-failed">
            {index < calls.length - 1
              ? `“${call.title}” had errors, so Corvus rebuilt it.`
              : `“${call.title}” had errors and wasn't shown.`}
          </p>
        ) : liveThreadId !== null ? (
          <ExplorerFrame
            key={call.toolCallId}
            call={call}
            html={call.html}
            initialState={null}
            report={{ threadId: liveThreadId, toolCallId: call.toolCallId }}
            {...refProps}
          />
        ) : (
          <StoredExplorer key={call.toolCallId} call={call} {...refProps} />
        ),
      )}
    </div>
  )
}

/** An explorer from a stored message: HTML and saved state come from the server. */
function StoredExplorer({ call, ...refProps }: { call: ExplorerCall } & RefProps) {
  const query = useExplorer(call.explorerId)
  if (call.explorerId === null) {
    // The turn stopped before the tool finished, so nothing was stored.
    return (
      <ExplorerFrame
        call={call}
        html={call.html}
        initialState={null}
        report={null}
        note="This explorer wasn't saved; its state won't be kept."
        {...refProps}
      />
    )
  }
  if (query.data) {
    return (
      <ExplorerFrame
        call={call}
        html={query.data.html}
        initialState={query.data.state}
        report={null}
        {...refProps}
      />
    )
  }
  return (
    <figure className="chat-explorer">
      <figcaption className="chat-explorer-title">{call.title}</figcaption>
      <div className="chat-explorer-placeholder" style={{ height: DEFAULT_FRAME_HEIGHT }}>
        {query.isError ? "Couldn't load this explorer." : null}
      </div>
    </figure>
  )
}

function currentScheme(): 'light' | 'dark' {
  return getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'dark' : 'light'
}

function ExplorerFrame({
  call,
  html,
  initialState,
  report,
  note,
  sourceIds,
  onSelectRef,
}: {
  call: ExplorerCall
  html: string
  initialState: unknown
  /** Where to send the render report; null when no turn is waiting for one. */
  report: { threadId: string; toolCallId: string } | null
  note?: string
} & RefProps) {
  const activeRef = useLayoutStore((s) => s.fileRef)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(DEFAULT_FRAME_HEIGHT)
  const [result, setResult] = useState<ExplorerReport['status'] | null>(null)
  const [errors, setErrors] = useState<ExplorerError[]>([])
  const reportMutation = useReportExplorer()
  const saveMutation = useSaveExplorerState()

  // The document is built once per HTML: a state save or a re-render must not reload it.
  const [doc] = useState(
    () =>
      wrap(html, {
        origin: window.location.origin,
        scheme: currentScheme(),
        tokens: readTokens((name) =>
          getComputedStyle(document.documentElement).getPropertyValue(name),
        ),
        state: initialState,
      }).doc,
  )

  // State waits for the explorer id (the tool result) and is debounced.
  const explorerId = call.explorerId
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
  const reportRef = useRef(report)
  reportRef.current = report
  const reportMutate = reportMutation.mutate

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // The frame's origin is "null", so its window is what identifies it.
      if (event.source === null || event.source !== frameRef.current?.contentWindow) return
      const message = parseFrameMessage(event.data)
      if (!message) return
      switch (message.method) {
        case 'size':
          setHeight(clampHeight(message.height, window.innerHeight))
          break
        case 'error':
          setErrors((prev) => (prev.length >= 20 ? prev : [...prev, message.error]))
          break
        case 'ready': {
          setResult(message.status)
          const target = reportRef.current
          if (target && !reported.current) {
            reported.current = true
            reportMutate({
              threadId: target.threadId,
              report: {
                toolCallId: target.toolCallId,
                status: message.status,
                errors: message.errors,
              },
            })
          }
          break
        }
        case 'state':
          pendingState.current = { state: message.state }
          clearTimeout(saveTimer.current)
          saveTimer.current = setTimeout(() => saveRef.current(), STATE_DEBOUNCE_MS)
          break
        case 'initialized':
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [reportMutate])

  const showErrors = result !== null && result !== 'ok' && report === null

  return (
    <figure className="chat-explorer">
      <figcaption className="chat-explorer-title">{call.title}</figcaption>
      <iframe
        ref={frameRef}
        className="chat-explorer-frame"
        title={call.title}
        sandbox="allow-scripts"
        srcDoc={doc}
        allow=""
        referrerPolicy="no-referrer"
        loading={report ? 'eager' : 'lazy'}
        style={{ height }}
      />
      {call.caption ? (
        <Markdown
          className="chat-explorer-caption"
          content={call.caption}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        />
      ) : null}
      {note ? <p className="chat-explorer-note">{note}</p> : null}
      {showErrors ? (
        <p className="chat-explorer-note chat-explorer-note--error">
          {result === 'empty'
            ? 'This explorer drew nothing.'
            : `This explorer hit ${errors.length === 1 ? 'an error' : `${errors.length} errors`}: ${errors[0]?.message ?? ''}`}
        </p>
      ) : null}
    </figure>
  )
}
