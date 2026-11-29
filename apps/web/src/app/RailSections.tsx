import './rail-sections.css'
import type { SourceDto } from '@corvus/shared'
import { ChevronRight, Settings2 } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react'
import { queryErrorMessage } from '../api/status.ts'
import { useThreads } from '../api/threads.ts'
import { SourceTree } from '../features/sources/SourceTree.tsx'
import { ThreadList } from '../features/threads/ThreadList.tsx'
import { useThreadActions } from '../features/threads/useThreadActions.ts'
import { readStored, writeStored } from '../lib/storage.ts'
import { Hint } from '../ui/Hint.tsx'
import {
  clampSplit,
  parseSections,
  parseSplit,
  type RailSection,
  SPLIT_DEFAULT,
  toggleSection,
  visibleSections,
} from './railSections.logic.ts'

export const RAIL_SECTIONS_STORAGE_KEY = 'corvus.railSections'
export const RAIL_SPLIT_STORAGE_KEY = 'corvus.railSplit'

type RailSectionsProps = {
  /** The phone's rail drawer: one section at a time. */
  exclusive: boolean
  sources: readonly SourceDto[]
  sourcesLoading: boolean
  offline: boolean
  sourcesError: string | null
  activeFileRef: string | null
  activeThreadId: string | null
  onOpenFile: (ref: string) => void
  onManageSources: () => void
  onSelectThread: (threadId: string) => void
}

/** The rail's Sources and Chats sections, opened independently, split by a drag handle. */
export function RailSections({
  exclusive,
  sources,
  sourcesLoading,
  offline,
  sourcesError,
  activeFileRef,
  activeThreadId,
  onOpenFile,
  onManageSources,
  onSelectThread,
}: RailSectionsProps) {
  const [sections, setSections] = useState(() =>
    parseSections(readStored(RAIL_SECTIONS_STORAGE_KEY)),
  )
  const [split, setSplit] = useState(() => parseSplit(readStored(RAIL_SPLIT_STORAGE_KEY)))
  const [dragging, setDragging] = useState(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const threadsQuery = useThreads()
  const { renameThread, deleteThread } = useThreadActions()
  const threads = threadsQuery.data ?? []
  const threadsError = threadsQuery.error
    ? queryErrorMessage(threadsQuery.error, "Couldn't load chats.")
    : null

  const visible = visibleSections(sections, exclusive)
  const both = visible.sources && visible.chats

  function toggle(section: RailSection): void {
    setSections((current) => {
      const next = toggleSection(current, section, exclusive)
      writeStored(RAIL_SECTIONS_STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }

  function commitSplit(next: number): void {
    const total = bodyRef.current?.getBoundingClientRect().height ?? 0
    const clamped = clampSplit(next, total)
    setSplit(clamped)
    writeStored(RAIL_SPLIT_STORAGE_KEY, String(Math.round(clamped * 1000) / 1000))
  }

  function onSplitPointerDown(event: PointerEvent<HTMLHRElement>): void {
    if (event.button !== 0 || !bodyRef.current) return
    event.preventDefault()
    const rect = bodyRef.current.getBoundingClientRect()
    let latest = split
    setDragging(true)
    const onMove = (move: globalThis.PointerEvent) => {
      latest = clampSplit((move.clientY - rect.top) / rect.height, rect.height)
      setSplit(latest)
    }
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      setDragging(false)
      commitSplit(latest)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  function onSplitKeyDown(event: KeyboardEvent<HTMLHRElement>): void {
    const step = event.shiftKey ? 0.15 : 0.05
    let next: number | null = null
    if (event.key === 'ArrowUp') next = split - step
    else if (event.key === 'ArrowDown') next = split + step
    else if (event.key === 'Home') next = SPLIT_DEFAULT
    if (next === null) return
    event.preventDefault()
    commitSplit(next)
  }

  const totalChanges = sources.reduce((sum, s) => sum + (s.git?.uncommitted ?? 0), 0)
  const anyRunning = threads.some((t) => t.running)
  const style = { '--rail-split': split } as CSSProperties

  return (
    <div
      ref={bodyRef}
      className="rail-body"
      style={style}
      data-split={both ? 'true' : undefined}
      data-resizing={dragging ? 'true' : undefined}
    >
      <RailSectionFrame
        id="sources"
        title="Sources"
        open={visible.sources}
        onToggle={() => toggle('sources')}
        summary={
          totalChanges > 0 &&
          !visible.sources && (
            <span className="mono rail-section-changes">
              ±{totalChanges}
              <span className="sr-only"> uncommitted</span>
            </span>
          )
        }
        action={
          <Hint label="Manage sources" side="bottom" align="end">
            <button
              type="button"
              className="btn btn--ghost btn--icon rail-section-btn"
              aria-label="Manage sources"
              onClick={onManageSources}
            >
              <Settings2 size={14} aria-hidden="true" />
            </button>
          </Hint>
        }
      >
        <SourceTree
          sources={sources}
          loading={sourcesLoading}
          offline={offline}
          error={sourcesError}
          activeRef={activeFileRef}
          onOpenFile={onOpenFile}
          onManage={onManageSources}
        />
      </RailSectionFrame>

      {both && (
        <hr
          aria-label="Resize Sources and Chats"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(split * 100)}
          tabIndex={0}
          className="rail-split-handle"
          data-active={dragging ? 'true' : undefined}
          onPointerDown={onSplitPointerDown}
          onDoubleClick={() => commitSplit(SPLIT_DEFAULT)}
          onKeyDown={onSplitKeyDown}
        />
      )}

      <RailSectionFrame
        id="chats"
        title="Chats"
        open={visible.chats}
        onToggle={() => toggle('chats')}
        summary={
          anyRunning &&
          !visible.chats && (
            <span className="rail-section-running">
              <span className="streaming-dot" aria-hidden="true" />
              <span className="sr-only"> (a chat is answering)</span>
            </span>
          )
        }
      >
        <ThreadList
          threads={threads}
          activeThreadId={activeThreadId}
          loading={threadsQuery.isPending}
          error={threadsError}
          onSelectThread={onSelectThread}
          onRenameThread={renameThread}
          onDeleteThread={(thread) => void deleteThread(thread)}
        />
      </RailSectionFrame>
    </div>
  )
}

function RailSectionFrame({
  id,
  title,
  open,
  onToggle,
  summary,
  action,
  children,
}: {
  id: RailSection
  title: string
  open: boolean
  onToggle: () => void
  summary?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  const bodyId = `rail-section-${id}`
  return (
    <section className="rail-section" data-section={id} data-open={open ? 'true' : undefined}>
      <div className="rail-section-head">
        <button
          type="button"
          className="rail-section-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <ChevronRight size={12} aria-hidden="true" className="tree-chevron" />
          <span className="rail-section-title">{title}</span>
          {summary}
        </button>
        {action}
      </div>
      {open && (
        <div id={bodyId} className="rail-section-body">
          {children}
        </div>
      )}
    </section>
  )
}
