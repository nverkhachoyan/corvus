import type { ArtifactKind, FileDto, ListDto } from '@corvus/shared'
import {
  Check,
  Copy,
  Crosshair,
  FileCode2,
  FileText,
  Folder,
  Layers,
  ListChecks,
  MessageSquarePlus,
  Search,
  X,
} from 'lucide-react'
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getFile, listDirectory } from '../api.ts'
import { copyToClipboard } from '../lib/clipboard.ts'
import { highlightCodeLines, languageFromPath, languageLabel } from '../lib/highlight.ts'
import { formatCanonicalRef, type LineRange, shortRefLabel } from '../lib/refs.ts'
import { HighlightedHtml } from './HighlightedCode.tsx'
import { Hint } from './Hint.tsx'

type FilePanelProps = {
  refString: string
  /** In a folder listing, the file shown beside it, marked as current. */
  activeRef?: string | null
  /** Opens the Generate dialog for a quiz or flashcards on this ref. */
  onGenerate: (kind: ArtifactKind, ref: string) => void
  /** Drops a ref-focused question starter into the Chat composer. */
  onAskRef: (ref: string) => void
  /** Navigates to another file or directory ref inside the File panel. */
  onSelectRef: (ref: string) => void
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

function formatBytes(size?: number): string {
  if (size === undefined) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function isCodeFile(path: string): boolean {
  const lang = languageFromPath(path)
  return lang !== null && lang !== 'markdown' && lang !== 'plaintext'
}

export function FilePanel({
  refString,
  activeRef = null,
  onGenerate,
  onAskRef,
  onSelectRef,
}: FilePanelProps) {
  const location = useMemo(() => parseRefLocation(refString), [refString])
  const activePath = activeRef?.split('#')[0] ?? null

  const [file, setFile] = useState<FileDto | null>(null)
  const [dirList, setDirList] = useState<ListDto | null>(null)
  const [dirFilter, setDirFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [selection, setSelection] = useState<LineRange | null>(null)
  const selectionAnchorRef = useRef<number | null>(null)

  const firstHighlightedRef = useRef<HTMLDivElement | null>(null)
  const copyTimeoutRef = useRef<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setSelection(null)
    selectionAnchorRef.current = null
    setDirFilter('')

    if (location.isDir) {
      setFile(null)
      const listRef = location.path
        ? `${location.sourceId}:${location.path}`
        : `${location.sourceId}:`
      listDirectory(listRef, controller.signal)
        .then((dto) => {
          setDirList(dto)
          setLoading(false)
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          setDirList(null)
          setError(err instanceof Error ? err.message : 'Failed to list directory')
          setLoading(false)
        })
    } else {
      setDirList(null)
      getFile(refString, controller.signal)
        .then((dto) => {
          setFile(dto)
          setLoading(false)
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          setFile(null)
          setError(err instanceof Error ? err.message : 'Failed to load file')
          setLoading(false)
        })
    }

    return () => controller.abort()
  }, [refString, location])

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  const language = useMemo(() => (file ? languageFromPath(file.path) : null), [file])
  const langBadge = useMemo(() => languageLabel(language), [language])
  const highlightedLines = useMemo(
    () => (file ? highlightCodeLines(file.text, language) : []),
    [file, language],
  )

  const citedStart = file?.range?.start ?? null
  const citedEnd = file?.range?.end ?? null

  const scrollToCited = useCallback(() => {
    if (!firstHighlightedRef.current) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    firstHighlightedRef.current.scrollIntoView({
      block: 'center',
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }, [])

  useEffect(() => {
    if (!loading && file && citedStart !== null && firstHighlightedRef.current) {
      scrollToCited()
    }
  }, [loading, file, citedStart, scrollToCited])

  const effectiveRef = useMemo(() => {
    if (!file) return refString
    if (selection) {
      return formatCanonicalRef(file.sourceId, file.path, selection)
    }
    return file.ref
  }, [file, refString, selection])

  async function handleCopyRef(targetRef = effectiveRef): Promise<void> {
    const ok = await copyToClipboard(targetRef)
    setCopyState(ok ? 'copied' : 'failed')
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current)
    }
    copyTimeoutRef.current = window.setTimeout(() => setCopyState('idle'), 1600)
  }

  function handleLineMouseDown(event: MouseEvent<HTMLButtonElement>): void {
    if (event.shiftKey) {
      // Prevent browser text selection while extending a line range.
      event.preventDefault()
    }
  }

  function handleLineClick(lineNumber: number, event: MouseEvent<HTMLButtonElement>): void {
    const anchor = selectionAnchorRef.current
    if (event.shiftKey && anchor !== null) {
      const start = Math.min(anchor, lineNumber)
      const end = Math.max(anchor, lineNumber)
      setSelection({ start, end })
      return
    }
    if (selection && selection.start === lineNumber && selection.end === lineNumber) {
      setSelection(null)
      selectionAnchorRef.current = null
      return
    }
    selectionAnchorRef.current = lineNumber
    setSelection({ start: lineNumber, end: lineNumber })
  }

  const breadcrumbItems = useMemo(() => {
    const srcId = file?.sourceId ?? location.sourceId
    const pathParts = (file ? file.path : location.path).split('/').filter((s) => s.length > 0)
    const items: { label: string; ref: string; isLeaf: boolean }[] = [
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

  const filteredEntries = useMemo(() => {
    if (!dirList) return []
    const needle = dirFilter.trim().toLowerCase()
    if (!needle) return dirList.entries
    return dirList.entries.filter((entry) => entry.name.toLowerCase().includes(needle))
  }, [dirList, dirFilter])

  const selectionLineCount = selection ? selection.end - selection.start + 1 : 0
  const selectionRangeLabel = selection
    ? selection.start === selection.end
      ? `L${selection.start}`
      : `L${selection.start}–${selection.end}`
    : null

  return (
    <section className="file-panel" aria-label={location.isDir ? 'Source browser' : 'File viewer'}>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copyState === 'copied'
          ? 'Ref copied to clipboard'
          : copyState === 'failed'
            ? 'Could not copy ref'
            : ''}
      </span>
      <header className="file-panel-header">
        <div className="file-panel-meta">
          <div className="file-panel-crumb-row">
            {/* Drawn in reverse with row-reverse, so a long path loses its leading folders, not the file name. */}
            <nav
              className="file-breadcrumb mono"
              aria-label="File path"
              title={breadcrumbItems.map((b) => b.label).join(' / ')}
            >
              {breadcrumbItems
                .map((item, idx) => (
                  <span
                    key={item.ref}
                    className={
                      item.isLeaf
                        ? 'file-breadcrumb-part file-breadcrumb-part--leaf'
                        : 'file-breadcrumb-part'
                    }
                  >
                    {idx > 0 && (
                      <span className="file-breadcrumb-sep" aria-hidden="true">
                        /
                      </span>
                    )}
                    {item.isLeaf ? (
                      <span className="file-breadcrumb-leaf">{item.label}</span>
                    ) : (
                      <button
                        type="button"
                        className="file-breadcrumb-btn"
                        onClick={() => onSelectRef(item.ref)}
                        title={`Browse ${item.ref}`}
                      >
                        {item.label}
                      </button>
                    )}
                  </span>
                ))
                .reverse()}
            </nav>
            {!location.isDir && langBadge && (
              <span className="file-lang-tag mono">{langBadge}</span>
            )}
          </div>

          <div className="file-panel-ref mono tabular" title={effectiveRef}>
            {location.isDir
              ? `${location.sourceId}:${location.path || '/'}${dirList ? ` · ${dirList.entries.length} items` : ''}`
              : `${shortRefLabel(effectiveRef)}${file ? ` · ${file.totalLines} lines` : ''}`}
          </div>
        </div>

        {!location.isDir && (
          <div className="file-panel-actions">
            {citedStart !== null && selection !== null && (
              <Hint
                label={`Jump to cited L${citedStart}${citedEnd && citedEnd !== citedStart ? `–${citedEnd}` : ''}`}
                side="bottom"
              >
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Jump to cited lines"
                  onClick={() => {
                    setSelection(null)
                    selectionAnchorRef.current = null
                    scrollToCited()
                  }}
                >
                  <Crosshair size={14} aria-hidden="true" />
                </button>
              </Hint>
            )}
            <Hint label="Ask about these lines in chat" side="bottom">
              <button
                type="button"
                className="btn btn--ghost btn--icon-text"
                aria-label="Ask about these lines in chat"
                onClick={() => onAskRef(effectiveRef)}
              >
                <MessageSquarePlus size={14} aria-hidden="true" />
                <span>Ask</span>
              </button>
            </Hint>
            <Hint label="Make a quiz on these lines" side="bottom">
              <button
                type="button"
                className="btn btn--ghost btn--icon-text"
                aria-label="Make a quiz on these lines"
                onClick={() => onGenerate('quiz', effectiveRef)}
              >
                <ListChecks size={14} aria-hidden="true" />
                <span>Quiz</span>
              </button>
            </Hint>
            <Hint label="Make flashcards on these lines" side="bottom">
              <button
                type="button"
                className="btn btn--ghost btn--icon-text"
                aria-label="Make flashcards on these lines"
                onClick={() => onGenerate('flashcards', effectiveRef)}
              >
                <Layers size={14} aria-hidden="true" />
                <span>Cards</span>
              </button>
            </Hint>
            <Hint label="Copy ref" side="bottom" align="end">
              <button
                type="button"
                className="btn btn--ghost btn--icon-text"
                onClick={() => void handleCopyRef()}
                aria-label={
                  copyState === 'copied'
                    ? 'Ref copied'
                    : copyState === 'failed'
                      ? 'Copy failed'
                      : 'Copy ref'
                }
              >
                {copyState === 'copied' ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                <span>
                  {copyState === 'copied'
                    ? 'Copied'
                    : copyState === 'failed'
                      ? 'Copy failed'
                      : 'Copy'}
                </span>
              </button>
            </Hint>
          </div>
        )}
      </header>

      {!location.isDir && selection && file && (
        <div className="file-selection-bar" role="status">
          <span className="mono tabular file-selection-label">
            Selected <strong>{selectionRangeLabel}</strong> ({selectionLineCount}{' '}
            {selectionLineCount === 1 ? 'line' : 'lines'})
          </span>
          <span className="file-selection-hint">Shift+click to extend</span>
          <button
            type="button"
            className="btn btn--ghost btn--icon file-selection-clear"
            aria-label="Clear line selection"
            onClick={() => {
              setSelection(null)
              selectionAnchorRef.current = null
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="file-panel-body">
        {loading && (
          <div className="panel-state mono" role="status">
            Loading {refString}…
          </div>
        )}

        {!loading && error && (
          <div className="panel-state panel-state--error" role="alert">
            <p className="panel-error-title">
              Could not load {location.isDir ? 'directory' : 'file'}
            </p>
            <p className="panel-error-detail mono">{error}</p>
          </div>
        )}

        {!loading && !error && location.isDir && dirList && (
          <div className="dir-browser">
            <div className="dir-browser-search">
              <Search size={13} aria-hidden="true" className="dir-browser-search-icon" />
              <input
                type="search"
                className="dir-browser-input"
                placeholder="Filter files in this folder…"
                aria-label="Filter files in this folder"
                value={dirFilter}
                onChange={(e) => setDirFilter(e.target.value)}
              />
            </div>
            {filteredEntries.length === 0 ? (
              <div className="panel-state mono">
                {dirList.entries.length === 0 ? '(empty directory)' : 'No matching files.'}
              </div>
            ) : (
              <ul className="dir-list" aria-label="Directory contents">
                {filteredEntries.map((entry) => {
                  const targetRef =
                    entry.kind === 'dir'
                      ? `${location.sourceId}:${entry.path}/`
                      : `${location.sourceId}:${entry.path}`
                  const Icon =
                    entry.kind === 'dir' ? Folder : isCodeFile(entry.path) ? FileCode2 : FileText
                  const isActive = targetRef === activePath
                  return (
                    <li key={entry.path}>
                      <button
                        type="button"
                        className={isActive ? 'dir-entry dir-entry--active' : 'dir-entry'}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => onSelectRef(targetRef)}
                      >
                        <Icon
                          size={14}
                          aria-hidden="true"
                          className={
                            entry.kind === 'dir'
                              ? 'dir-entry-icon dir-entry-icon--dir'
                              : 'dir-entry-icon'
                          }
                        />
                        <span className="dir-entry-name mono">
                          {entry.name}
                          {entry.kind === 'dir' ? '/' : ''}
                        </span>
                        {entry.kind === 'file' && entry.size !== undefined && (
                          <span className="dir-entry-size mono tabular">
                            {formatBytes(entry.size)}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {!loading && !error && !location.isDir && file && (
          <section className="code-viewer" aria-label={file.path}>
            {highlightedLines.length === 0 ? (
              <div className="panel-state mono">(empty file)</div>
            ) : (
              highlightedLines.map((lineHtml, idx) => {
                const lineNum = idx + 1
                const isCited =
                  citedStart !== null &&
                  citedEnd !== null &&
                  lineNum >= citedStart &&
                  lineNum <= citedEnd
                const isSelected =
                  selection !== null && lineNum >= selection.start && lineNum <= selection.end
                const isFirstCited = citedStart !== null && lineNum === citedStart

                let rowClass = 'code-line'
                if (isSelected) rowClass += ' code-line--selected'
                else if (isCited) rowClass += ' code-line--highlighted'

                return (
                  <div
                    key={lineNum}
                    ref={isFirstCited ? firstHighlightedRef : undefined}
                    className={rowClass}
                  >
                    <button
                      type="button"
                      className="code-line-num mono tabular"
                      title="Click to select line · Shift+click for range"
                      aria-label={`Select line ${lineNum}`}
                      aria-pressed={isSelected}
                      onMouseDown={handleLineMouseDown}
                      onClick={(event) => handleLineClick(lineNum, event)}
                    >
                      {lineNum}
                    </button>
                    <span className="code-line-text mono">
                      <HighlightedHtml html={lineHtml} />
                    </span>
                  </div>
                )
              })
            )}
          </section>
        )}
      </div>
    </section>
  )
}
