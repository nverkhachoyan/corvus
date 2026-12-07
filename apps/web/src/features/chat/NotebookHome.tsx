import './notebook-home.css'
import type { NotebookDto, PickUpRowDto } from '@corvus/shared/notebooks'
import {
  BookOpen,
  ChevronRight,
  Cpu,
  Ellipsis,
  GitBranch,
  ImageMinus,
  ImagePlus,
  Layers,
  NotebookPen,
  RefreshCw,
  Tag,
} from 'lucide-react'
import { type ChangeEvent, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  useNotebookHome,
  useNotebookOverview,
  useRefreshOverview,
  useSetCover,
} from '../../api/home.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useCompanionStore } from '../../state/companion.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { formatRoute, navigate, useNotebookId } from '../../state/route.ts'
import { openStudyLog } from '../../state/studyLog.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { NotebookModelDialog } from '../settings/NotebookModelDialog.tsx'
import { homeMeta, overviewSegments, rowRoute } from './notebookHome.logic.ts'

const COVER_TYPES = 'image/png,image/jpeg,image/webp'

/**
 * The top of an empty, unsaved chat (M20): the notebook's cover and title, its overview, and
 * rows to pick up where you left off. The suggestion chips and composer follow below it.
 */
export function NotebookHome({
  notebook,
  sourceCount,
  started,
}: {
  notebook: NotebookDto | undefined
  sourceCount: number
  /** The first message is sent: the header stays as the top of the thread, without the rows. */
  started: boolean
}) {
  const [notice, setNotice] = useState<string | null>(null)
  const [modelOpen, setModelOpen] = useState(false)
  const name = notebook?.name ?? ''
  const meta = notebook ? homeMeta(sourceCount, notebook.createdAt) : ''

  const menu = notebook ? (
    <HomeMenu
      notebook={notebook}
      canRefresh={sourceCount > 0}
      onError={setNotice}
      onDefaultModel={() => setModelOpen(true)}
    />
  ) : null

  return (
    <header className="nb-home">
      {notebook?.coverUrl ? (
        <div className="nb-cover">
          <img className="nb-cover-image" src={notebook.coverUrl} alt="" />
          <div className="nb-cover-title">
            <h1 className="nb-title">{name}</h1>
            <div className="nb-cover-menu">{menu}</div>
          </div>
        </div>
      ) : (
        <div className="nb-title-row">
          <h1 className="nb-title">{name}</h1>
          {menu}
        </div>
      )}
      {meta && <p className="nb-meta">{meta}</p>}
      {notice && <StateLine error>{notice}</StateLine>}
      {sourceCount > 0 && <Overview />}
      {!started && sourceCount > 0 && <PickUpRows />}
      {modelOpen && notebook && (
        <NotebookModelDialog notebook={notebook} onClose={() => setModelOpen(false)} />
      )}
    </header>
  )
}

function HomeMenu({
  notebook,
  canRefresh,
  onError,
  onDefaultModel,
}: {
  notebook: NotebookDto
  canRefresh: boolean
  onError: (message: string | null) => void
  onDefaultModel: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const setCover = useSetCover()
  const refresh = useRefreshOverview()
  const overview = useNotebookOverview(canRefresh).data
  const hasCover = notebook.coverUrl !== null

  function pickCover(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    onError(null)
    setCover.mutate(
      { notebookId: notebook.id, file },
      { onError: (err) => onError(queryErrorMessage(err, 'Couldn’t set the cover')) },
    )
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept={COVER_TYPES}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={pickCover}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="nb-menu"
              aria-label={`${notebook.name} actions`}
            />
          }
        >
          <Ellipsis size={16} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" sideOffset={4} className="min-w-48">
          <DropdownMenuItem onClick={() => fileRef.current?.click()}>
            <ImagePlus size={14} aria-hidden="true" />
            <span>{hasCover ? 'Change cover…' : 'Add cover…'}</span>
          </DropdownMenuItem>
          {hasCover && (
            <DropdownMenuItem
              onClick={() => {
                onError(null)
                setCover.mutate(
                  { notebookId: notebook.id, file: null },
                  {
                    onError: (err) => onError(queryErrorMessage(err, 'Couldn’t remove the cover')),
                  },
                )
              }}
            >
              <ImageMinus size={14} aria-hidden="true" />
              <span>Remove cover</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!canRefresh || overview?.available === false || overview?.writing === true}
            onClick={() => {
              onError(null)
              refresh.mutate(undefined, {
                onError: (err) => onError(queryErrorMessage(err, 'Couldn’t refresh the overview')),
              })
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Refresh overview</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onDefaultModel}>
            <Cpu size={14} aria-hidden="true" />
            <span>Default model…</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** The cached overview: three lines on a phone, the rest a tap away. */
function Overview() {
  const overview = useNotebookOverview().data
  const textRef = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  const text = overview?.text ?? null

  // Whether the clamp hides anything, so the toggle only shows when it does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures when the text changes
  useLayoutEffect(() => {
    const el = textRef.current
    if (!el || expanded) return
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, expanded])

  if (!overview) return null
  if (text === null) {
    return overview.writing ? <p className="nb-overview-pending">Writing an overview…</p> : null
  }
  return (
    <div className="nb-overview">
      {/* Tapping the clamped text expands it too; the More button is the keyboard way. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the More button below does the same */}
      <p
        ref={textRef}
        id="nb-overview-text"
        className="nb-overview-text"
        data-expanded={expanded || undefined}
        onClick={() => clamped && setExpanded(true)}
      >
        {overviewSegments(text).map((segment, i) =>
          segment.bold ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: segments never reorder
            <strong key={i}>{segment.text}</strong>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: segments never reorder
            <span key={i}>{segment.text}</span>
          ),
        )}
      </p>
      {(clamped || expanded) && (
        <button
          type="button"
          className="nb-overview-more"
          aria-expanded={expanded}
          aria-controls="nb-overview-text"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </div>
  )
}

function rowIcon(kind: PickUpRowDto['kind']) {
  switch (kind) {
    case 'continue':
      return BookOpen
    case 'tagged':
      return Tag
    case 'repo':
      return GitBranch
    case 'review':
      return Layers
    case 'studyLog':
      return NotebookPen
  }
}

function PickUpRows() {
  const notebookId = useNotebookId()
  const rows = useNotebookHome().data?.rows ?? []
  const openRef = useLayoutStore((s) => s.openRef)
  if (rows.length === 0) return null

  function act(row: PickUpRowDto): void {
    if (row.kind === 'repo') {
      openRef(`${row.sourceId}:`)
      return
    }
    if (row.kind === 'studyLog') {
      openStudyLog()
      return
    }
    if (row.kind === 'tagged') {
      useCompanionStore.getState().openNotes(row.tag)
      const route = rowRoute(row)
      if (route) {
        void navigate(route).then(() => useLayoutStore.getState().showPanel(true))
      }
    }
  }

  return (
    <ul className="nb-rows" aria-label="Pick up where you left off">
      {rows.map((row) => {
        const Icon = rowIcon(row.kind)
        const route = row.kind === 'tagged' ? null : rowRoute(row)
        const body = (
          <>
            <Icon className="nb-row-icon" size={16} aria-hidden="true" />
            <span className="nb-row-text">
              <span className="nb-row-label">{row.label}</span>
              {row.detail && <span className="nb-row-detail">{row.detail}</span>}
            </span>
            {row.kind === 'continue' && (
              <span className="nb-row-progress" aria-hidden="true">
                <span style={{ width: `${Math.round(row.progress * 100)}%` }} />
              </span>
            )}
            <ChevronRight className="nb-row-chevron" size={16} aria-hidden="true" />
          </>
        )
        return (
          <li key={`${row.kind}:${row.label}`}>
            {route ? (
              <a className="nb-row" href={formatRoute(route, notebookId)}>
                {body}
              </a>
            ) : (
              <button type="button" className="nb-row" onClick={() => act(row)}>
                {body}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
