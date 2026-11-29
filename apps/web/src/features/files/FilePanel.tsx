import './files.css'
import type { ArtifactKind } from '@corvus/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UNREACHABLE } from '../../api/client.ts'
import { useDirectory, useFile } from '../../api/files.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { copyToClipboard } from '../../lib/clipboard.ts'
import { languageFromPath } from '../../lib/highlight.ts'
import { formatCanonicalRef, type LineRange } from '../../lib/refs.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { DirListing } from './DirListing.tsx'
import { FileBody } from './FileBody.tsx'
import { type BreadcrumbItem, FileHeader } from './FileHeader.tsx'
import {
  readMarkdownPreviewPref,
  readWrapPref,
  writeMarkdownPreviewPref,
  writeWrapPref,
} from './filePrefs.ts'
import { EMPTY_LINE_SELECTION, type LineSelectionState, selectLine } from './lineSelection.logic.ts'

type FilePanelProps = {
  refString: string
  /** In a folder listing, the file shown beside it, marked as current. */
  activeRef?: string | null
  /** Opens the Generate dialog for a quiz or flashcards on this ref. */
  onGenerate: (kind: ArtifactKind, ref: string) => void
  /** Drops a ref-focused question starter into the Chat composer. */
  onAskRef: (ref: string) => void
  /** Navigates to another file or directory ref inside the file viewer. */
  onSelectRef: (ref: string) => void
  /** The ref the actions target (the file, its cited range, or the selected lines). */
  onEffectiveRefChange?: (ref: string) => void
}

function parseRefLocation(refString: string): {
  sourceId: string
  path: string
  isDir: boolean
} {
  const colonIdx = refString.indexOf(':')
  if (colonIdx === -1) {
    return { sourceId: refString, path: '', isDir: false }
  }
  const sourceId = refString.slice(0, colonIdx)
  const rawPath = refString.slice(colonIdx + 1).split('#')[0] ?? ''
  const isDir = rawPath.length === 0 || rawPath.endsWith('/')
  const path = rawPath.replace(/\/+$/, '')
  return { sourceId, path, isDir }
}

export function FilePanel({
  refString,
  activeRef = null,
  onGenerate,
  onAskRef,
  onSelectRef,
  onEffectiveRefChange,
}: FilePanelProps) {
  const location = useMemo(() => parseRefLocation(refString), [refString])
  const activePath = activeRef?.split('#')[0] ?? null
  const listRef = location.isDir
    ? location.path
      ? `${location.sourceId}:${location.path}`
      : `${location.sourceId}:`
    : null

  const statusQuery = useStatus()
  const sources = statusQuery.data?.sources
  // Guides cite other sources (the book), so every source id can be a ref in a preview.
  const sourceIds = useMemo(
    () => [...new Set([location.sourceId, ...(sources ?? []).map((s) => s.id)])],
    [location.sourceId, sources],
  )
  const isGuide = sources?.some((s) => s.id === location.sourceId && s.kind === 'guide') ?? false

  const fileQuery = useFile(location.isDir ? null : refString)
  const dirQuery = useDirectory(listRef)
  const file = location.isDir ? null : (fileQuery.data ?? null)
  const dirList = location.isDir ? (dirQuery.data ?? null) : null
  const loading = location.isDir ? dirQuery.isPending : fileQuery.isPending
  const error = location.isDir
    ? dirQuery.error
      ? queryErrorMessage(dirQuery.error, 'Failed to list directory')
      : null
    : fileQuery.error
      ? queryErrorMessage(fileQuery.error, 'Failed to load file')
      : null

  const [dirFilter, setDirFilter] = useState('')
  const [wrap, setWrap] = useState(readWrapPref)
  const [markdownPreview, setMarkdownPreview] = useState(readMarkdownPreviewPref)
  // A cited range opens in the source view, where its lines are marked, until toggled.
  const [viewOverride, setViewOverride] = useState<'preview' | 'source' | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [lineSelection, setLineSelection] = useState<LineSelectionState>(EMPTY_LINE_SELECTION)
  const selection = lineSelection.range

  const firstHighlightedRef = useRef<HTMLDivElement | null>(null)
  const copyTimeoutRef = useRef<number | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset view-local selection when the opened ref changes
  useEffect(() => {
    setLineSelection(EMPTY_LINE_SELECTION)
    setDirFilter('')
    setViewOverride(null)
  }, [refString])

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  const language = useMemo(() => (file ? languageFromPath(file.path) : null), [file])
  const citedStart = file?.range?.start ?? null
  const citedEnd = file?.range?.end ?? null

  const isMarkdown = language === 'markdown'
  const showPreview =
    isMarkdown &&
    (viewOverride !== null
      ? viewOverride === 'preview'
      : markdownPreview && citedStart === null && selection === null)

  const scrollToCited = useCallback(() => {
    if (!firstHighlightedRef.current) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    firstHighlightedRef.current.scrollIntoView({
      block: 'center',
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }, [])

  useEffect(() => {
    if (!loading && file && !showPreview && citedStart !== null && firstHighlightedRef.current) {
      scrollToCited()
    }
  }, [loading, file, citedStart, scrollToCited, showPreview])

  const effectiveRef = useMemo(() => {
    if (!file) return refString
    if (selection) {
      return formatCanonicalRef(file.sourceId, file.path, selection)
    }
    return file.ref
  }, [file, refString, selection])

  useEffect(() => {
    if (!location.isDir) onEffectiveRefChange?.(effectiveRef)
  }, [effectiveRef, location.isDir, onEffectiveRefChange])

  const handleCopyRef = useCallback(async () => {
    const ok = await copyToClipboard(effectiveRef)
    setCopyState(ok ? 'copied' : 'failed')
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current)
    }
    copyTimeoutRef.current = window.setTimeout(() => setCopyState('idle'), 1600)
  }, [effectiveRef])

  const handleLineClick = useCallback((lineNumber: number, shiftKey: boolean) => {
    setLineSelection((prev) => selectLine(prev, lineNumber, shiftKey))
  }, [])

  const breadcrumbs = useMemo<BreadcrumbItem[]>(() => {
    const srcId = file?.sourceId ?? location.sourceId
    const pathParts = (file ? file.path : location.path).split('/').filter((s) => s.length > 0)
    const items: BreadcrumbItem[] = [
      { label: srcId, ref: `${srcId}:`, isLeaf: pathParts.length === 0 },
    ]
    pathParts.forEach((segment, idx) => {
      const partial = pathParts.slice(0, idx + 1).join('/')
      const isLast = idx === pathParts.length - 1
      items.push({
        label: segment,
        ref: isLast && !location.isDir ? `${srcId}:${partial}` : `${srcId}:${partial}/`,
        isLeaf: isLast,
      })
    })
    return items
  }, [file, location])

  // The lines the actions target, shown under the path: a selection, else the cited range.
  const shownRange: LineRange | null =
    selection ?? (citedStart !== null ? { start: citedStart, end: citedEnd ?? citedStart } : null)

  return (
    <section className="file-panel" aria-label={location.isDir ? 'Source browser' : 'File viewer'}>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copyState === 'copied'
          ? 'Ref copied to clipboard'
          : copyState === 'failed'
            ? 'Could not copy ref'
            : ''}
      </span>

      <FileHeader
        breadcrumbs={breadcrumbs}
        isDir={location.isDir}
        hasFile={file !== null}
        effectiveRef={effectiveRef}
        isMarkdown={isMarkdown}
        showPreview={showPreview}
        wrap={wrap}
        copyState={copyState}
        shownRange={shownRange}
        hasSelection={selection !== null}
        hasCitedRange={citedStart !== null}
        onSelectRef={onSelectRef}
        onAskRef={onAskRef}
        onGenerate={onGenerate}
        onToggleMarkdownPreview={() => {
          const next = !showPreview
          setMarkdownPreview(next)
          setViewOverride(next ? 'preview' : 'source')
          writeMarkdownPreviewPref(next)
        }}
        onToggleWrap={() => {
          const next = !wrap
          setWrap(next)
          writeWrapPref(next)
        }}
        onCopyRef={() => void handleCopyRef()}
        onBackToCited={() => {
          setLineSelection(EMPTY_LINE_SELECTION)
          scrollToCited()
        }}
        onClearSelection={() => setLineSelection(EMPTY_LINE_SELECTION)}
      />

      <div className="file-panel-body">
        {loading && <StateLine className="panel-state">Loading…</StateLine>}

        {!loading && error && (
          <StateLine className="panel-state" error>
            {error === UNREACHABLE
              ? error
              : `Couldn't open this ${location.isDir ? 'folder' : 'file'}: ${error}`}
          </StateLine>
        )}

        {!loading && !error && location.isDir && dirList && (
          <DirListing
            sourceId={location.sourceId}
            dirList={dirList}
            activePath={activePath}
            filter={dirFilter}
            onFilterChange={setDirFilter}
            onSelectRef={onSelectRef}
          />
        )}

        {!loading && !error && !location.isDir && file && (
          <FileBody
            sourceIds={sourceIds}
            guideBlocks={isGuide}
            file={file}
            language={language}
            showPreview={showPreview}
            wrap={wrap}
            citedStart={citedStart}
            citedEnd={citedEnd}
            selection={selection}
            activeRef={activeRef}
            firstHighlightedRef={firstHighlightedRef}
            onSelectRef={onSelectRef}
            onLineClick={handleLineClick}
          />
        )}
      </div>
    </section>
  )
}
