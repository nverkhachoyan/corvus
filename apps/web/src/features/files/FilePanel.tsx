import type { ArtifactKind, FileDto, ListDto } from '@corvus/shared'
import {
  BookOpen,
  Check,
  Copy,
  FileCode2,
  FileText,
  Folder,
  Layers,
  ListChecks,
  MessageSquarePlus,
  Search,
  WrapText,
  X,
} from 'lucide-react'
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getFile, listDirectory, UNREACHABLE } from '../../api/client.ts'
import { copyToClipboard } from '../../lib/clipboard.ts'
import { highlightCodeLines, languageFromPath } from '../../lib/highlight.ts'
import { mdxToMarkdown } from '../../lib/mdx.ts'
import { formatCanonicalRef, type LineRange } from '../../lib/refs.ts'
import { readStored, writeStored } from '../../lib/storage.ts'
import { HighlightedHtml } from '../../ui/HighlightedCode.tsx'
import { Hint } from '../../ui/Hint.tsx'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'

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

function formatBytes(size?: number): string {
  if (size === undefined) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

const WRAP_STORAGE_KEY = 'corvus.fileWrap'

/**
 * Soft-wrap long lines? Remembered once toggled; until then on for phones, where panning
 * sideways loses the line numbers and your place, and off on wider screens.
 */
function initialWrap(): boolean {
  const stored = readStored(WRAP_STORAGE_KEY)
  if (stored === 'on') return true
  if (stored === 'off') return false
  return window.matchMedia('(max-width: 820px)').matches
}

const MARKDOWN_VIEW_STORAGE_KEY = 'corvus.markdownView'

/** Markdown files open rendered unless the source view was chosen last. */
function initialMarkdownPreview(): boolean {
  return readStored(MARKDOWN_VIEW_STORAGE_KEY) !== 'source'
}

/**
 * The ref a relative link in a Markdown file points to, or null for a link that leaves the
 * source (a URL, a mail link, an in-page anchor, a root-relative path, or one above the root).
 */
function resolveRelativeLink(sourceId: string, filePath: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) {
    return null
  }
  const target = href.split(/[?#]/)[0] ?? ''
  if (!target) return null
  let decoded: string
  try {
    decoded = decodeURI(target)
  } catch {
    return null
  }
  const parts = filePath.split('/').slice(0, -1)
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else {
      parts.push(segment)
    }
  }
  const joined = parts.join('/')
  const isDir = decoded.endsWith('/') || joined === ''
  return isDir ? `${sourceId}:${joined}${joined ? '/' : ''}` : `${sourceId}:${joined}`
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
  onEffectiveRefChange,
}: FilePanelProps) {
  const location = useMemo(() => parseRefLocation(refString), [refString])
  const activePath = activeRef?.split('#')[0] ?? null

  const [file, setFile] = useState<FileDto | null>(null)
  const [dirList, setDirList] = useState<ListDto | null>(null)
  const [dirFilter, setDirFilter] = useState('')
  const [wrap, setWrap] = useState(initialWrap)
  const [markdownPreview, setMarkdownPreview] = useState(initialMarkdownPreview)
  // A cited range opens in the source view, where its lines are marked, until toggled.
  const [viewOverride, setViewOverride] = useState<'preview' | 'source' | null>(null)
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
    setViewOverride(null)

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
  const highlightedLines = useMemo(
    () => (file ? highlightCodeLines(file.text, language) : []),
    [file, language],
  )

  const citedStart = file?.range?.start ?? null
  const citedEnd = file?.range?.end ?? null

  const isMarkdown = language === 'markdown'
  const showPreview =
    isMarkdown &&
    (viewOverride !== null
      ? viewOverride === 'preview'
      : markdownPreview && citedStart === null && selection === null)

  const previewText = useMemo(() => {
    if (!file || !isMarkdown) return ''
    return file.path.toLowerCase().endsWith('.mdx') ? mdxToMarkdown(file.text) : file.text
  }, [file, isMarkdown])

  const resolveLinkRef = useCallback(
    (href: string) => (file ? resolveRelativeLink(file.sourceId, file.path, href) : null),
    [file],
  )
  const sourceIds = useMemo(() => (file ? [file.sourceId] : []), [file])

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

  // The lines the actions target, shown under the path: a selection, else the cited range.
  const shownRange: LineRange | null =
    selection ?? (citedStart !== null ? { start: citedStart, end: citedEnd ?? citedStart } : null)
  const shownLineCount = shownRange ? shownRange.end - shownRange.start + 1 : 0
  const shownRangeLabel = shownRange
    ? shownRange.start === shownRange.end
      ? `L${shownRange.start}`
      : `L${shownRange.start}–${shownRange.end}`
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

          {!location.isDir && (
            <div className="file-panel-actions">
              <Hint label="Ask about these lines in chat" side="bottom">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Ask about these lines in chat"
                  onClick={() => onAskRef(effectiveRef)}
                >
                  <MessageSquarePlus size={15} aria-hidden="true" />
                </button>
              </Hint>
              <Hint label="Make a quiz on these lines" side="bottom">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Make a quiz on these lines"
                  onClick={() => onGenerate('quiz', effectiveRef)}
                >
                  <ListChecks size={15} aria-hidden="true" />
                </button>
              </Hint>
              <Hint label="Make flashcards on these lines" side="bottom">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Make flashcards on these lines"
                  onClick={() => onGenerate('flashcards', effectiveRef)}
                >
                  <Layers size={15} aria-hidden="true" />
                </button>
              </Hint>
              {isMarkdown && (
                <Hint label={showPreview ? 'Show Markdown source' : 'Show preview'} side="bottom">
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    aria-label={showPreview ? 'Show Markdown source' : 'Show preview'}
                    onClick={() => {
                      const next = !showPreview
                      setMarkdownPreview(next)
                      setViewOverride(next ? 'preview' : 'source')
                      writeStored(MARKDOWN_VIEW_STORAGE_KEY, next ? 'preview' : 'source')
                    }}
                  >
                    {showPreview ? (
                      <FileCode2 size={15} aria-hidden="true" />
                    ) : (
                      <BookOpen size={15} aria-hidden="true" />
                    )}
                  </button>
                </Hint>
              )}
              {!showPreview && (
                <Hint label={wrap ? "Don't wrap long lines" : 'Wrap long lines'} side="bottom">
                  <button
                    type="button"
                    className={
                      wrap ? 'btn btn--ghost btn--icon btn--toggled' : 'btn btn--ghost btn--icon'
                    }
                    aria-label="Wrap long lines"
                    aria-pressed={wrap}
                    onClick={() => {
                      const next = !wrap
                      setWrap(next)
                      writeStored(WRAP_STORAGE_KEY, next ? 'on' : 'off')
                    }}
                  >
                    <WrapText size={15} aria-hidden="true" />
                  </button>
                </Hint>
              )}
              <Hint
                label={copyState === 'copied' ? 'Copied' : `Copy ${effectiveRef}`}
                side="bottom"
                align="end"
              >
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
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
                    <Check size={15} aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                </button>
              </Hint>
            </div>
          )}
        </div>

        {!location.isDir && file && shownRange && (
          <div className="file-panel-range">
            <span className="mono tabular">{shownRangeLabel}</span>
            <span className="file-panel-range-count tabular">
              {shownLineCount} {shownLineCount === 1 ? 'line' : 'lines'}
              {selection ? ' selected' : ' cited'}
            </span>
            {selection && citedStart !== null && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setSelection(null)
                  selectionAnchorRef.current = null
                  scrollToCited()
                }}
              >
                Back to cited lines
              </button>
            )}
            {selection && (
              <button
                type="button"
                className="btn btn--ghost btn--icon file-panel-range-clear"
                aria-label="Clear line selection"
                onClick={() => {
                  setSelection(null)
                  selectionAnchorRef.current = null
                }}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </header>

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
              <StateLine className="panel-state">
                {dirList.entries.length === 0 ? 'Empty folder.' : 'No matching files.'}
              </StateLine>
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
                          <span className="dir-entry-size tabular">{formatBytes(entry.size)}</span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {!loading && !error && !location.isDir && file && showPreview && (
          <section className="markdown-preview" aria-label={file.path}>
            {previewText.trim() === '' ? (
              <StateLine className="panel-state">Empty file.</StateLine>
            ) : (
              <Markdown
                content={previewText}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
                resolveLinkRef={resolveLinkRef}
              />
            )}
          </section>
        )}

        {!loading && !error && !location.isDir && file && !showPreview && (
          <section
            className={wrap ? 'code-viewer code-viewer--wrap' : 'code-viewer'}
            aria-label={file.path}
          >
            {highlightedLines.length === 0 ? (
              <StateLine className="panel-state">Empty file.</StateLine>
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
