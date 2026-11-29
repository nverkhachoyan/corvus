import './rail-sections.css'
import type { SourceDto } from '@corvus/shared'
import { ChevronRight, Settings2, SquarePen } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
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
  type SectionHeights,
  SPLIT_DEFAULT,
  sectionHeights,
  toggleSection,
  visibleSections,
} from './railSections.logic.ts'

export const RAIL_SECTIONS_STORAGE_KEY = 'corvus.railSections'
export const RAIL_SPLIT_STORAGE_KEY = 'corvus.railSplit'

/** The 1px line between two open sections: the split handle or Chats' top border. */
const DIVIDER_PX = 1

type RailMeasure = SectionHeights & { total: number }

type RailSectionsProps = {
  /** The phone's rail drawer: one section at a time. */
  exclusive: boolean
  sources: readonly SourceDto[]
  sourcesLoading: boolean
  offline: boolean
  sourcesError: string | null
  activeFileRef: string | null
  activeThreadId: string | null
  /** The chat view is showing a new, unsaved chat. */
  newChatActive: boolean
  onOpenFile: (ref: string) => void
  onManageSources: () => void
  onAddSource: () => void
  onSelectThread: (threadId: string) => void
  onNewChat: () => void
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
  newChatActive,
  onOpenFile,
  onManageSources,
  onAddSource,
  onSelectThread,
  onNewChat,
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

  // With both open, each section takes its content's height until the two no longer fit, so a
  // short source list doesn't push Chats to the foot of the rail.
  const [measure, setMeasure] = useState<RailMeasure | null>(null)
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!both || !body) {
      setMeasure(null)
      return
    }
    const update = () => {
      const next = measureRail(body)
      setMeasure((current) =>
        current &&
        next &&
        current.total === next.total &&
        current.sources === next.sources &&
        current.chats === next.chats
          ? current
          : next,
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(body)
    for (const el of body.querySelectorAll('.rail-section-head, .rail-section-content')) {
      observer.observe(el)
    }
    return () => observer.disconnect()
  }, [both])
  const heights = both && measure ? sectionHeights(split, measure.total, measure) : null
  const fitsNaturally = both && measure !== null && heights === null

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
      data-fit={fitsNaturally ? 'natural' : undefined}
      data-resizing={dragging ? 'true' : undefined}
    >
      <RailSectionFrame
        id="sources"
        title="Sources"
        open={visible.sources}
        height={heights?.sources}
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
          onAdd={onAddSource}
        />
      </RailSectionFrame>

      {both && !fitsNaturally && (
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
        height={heights?.chats}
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
          leading={
            <button
              type="button"
              className="rail-new-chat"
              aria-current={newChatActive ? 'page' : undefined}
              onClick={onNewChat}
            >
              <SquarePen size={14} aria-hidden="true" />
              <span>New chat</span>
            </button>
          }
        />
      </RailSectionFrame>
    </div>
  )
}

function RailSectionFrame({
  id,
  title,
  open,
  height,
  onToggle,
  summary,
  action,
  children,
}: {
  id: RailSection
  title: string
  open: boolean
  /** A fixed height in pixels while both sections are open and don't fit. */
  height?: number | undefined
  onToggle: () => void
  summary?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  const bodyId = `rail-section-${id}`
  return (
    <section
      className="rail-section"
      data-section={id}
      data-open={open ? 'true' : undefined}
      style={height === undefined ? undefined : { flex: `0 0 ${height}px` }}
    >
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
          <div className="rail-section-content">{children}</div>
        </div>
      )}
    </section>
  )
}

/** The space two open sections share, and the height each would take at its content's size. */
function measureRail(body: HTMLElement): RailMeasure | null {
  const style = getComputedStyle(body)
  const total =
    body.clientHeight -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom) -
    DIVIDER_PX
  const sources = naturalHeight(body, 'sources')
  const chats = naturalHeight(body, 'chats')
  if (sources === null || chats === null) return null
  return { total: Math.floor(total), sources, chats }
}

function naturalHeight(body: HTMLElement, id: RailSection): number | null {
  const section = body.querySelector(`[data-section="${id}"]`)
  const head = section?.querySelector('.rail-section-head')
  const sectionBody = section?.querySelector('.rail-section-body')
  const content = section?.querySelector('.rail-section-content')
  if (!head || !sectionBody || !content) return null
  const padding = getComputedStyle(sectionBody)
  return Math.ceil(
    head.getBoundingClientRect().height +
      content.getBoundingClientRect().height +
      Number.parseFloat(padding.paddingTop) +
      Number.parseFloat(padding.paddingBottom),
  )
}
