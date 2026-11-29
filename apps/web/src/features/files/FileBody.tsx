import type { FileDto } from '@corvus/shared'
import { type MouseEvent, type RefObject, useCallback, useMemo } from 'react'
import { highlightCodeLines } from '../../lib/highlight.ts'
import { mdxToMarkdown } from '../../lib/mdx.ts'
import type { LineRange } from '../../lib/refs.ts'
import { HighlightedHtml } from '../../ui/HighlightedCode.tsx'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'

/**
 * The ref a relative link in a Markdown file points to, or null for a link that leaves the
 * source (a URL, a mail link, an in-page anchor, a root-relative path, or one above the root).
 */
export function resolveRelativeLink(
  sourceId: string,
  filePath: string,
  href: string,
): string | null {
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

export function FileBody({
  file,
  sourceIds,
  guideBlocks,
  language,
  showPreview,
  wrap,
  citedStart,
  citedEnd,
  selection,
  activeRef,
  firstHighlightedRef,
  onSelectRef,
  onLineClick,
}: {
  file: FileDto
  /** Source ids a preview may cite; refs to other sources (a guide's book) become chips too. */
  sourceIds: readonly string[]
  /** Render guide blocks: the file is part of a guide (ADR-0008). */
  guideBlocks: boolean
  language: string | null
  showPreview: boolean
  wrap: boolean
  citedStart: number | null
  citedEnd: number | null
  selection: LineRange | null
  activeRef: string | null
  firstHighlightedRef: RefObject<HTMLDivElement | null>
  onSelectRef: (ref: string) => void
  onLineClick: (lineNumber: number, shiftKey: boolean) => void
}) {
  const highlightedLines = useMemo(
    () => highlightCodeLines(file.text, language),
    [file.text, language],
  )
  const previewText = useMemo(() => {
    if (!showPreview) return ''
    return file.path.toLowerCase().endsWith('.mdx') ? mdxToMarkdown(file.text) : file.text
  }, [file.path, file.text, showPreview])

  const resolveLinkRef = useCallback(
    (href: string) => resolveRelativeLink(file.sourceId, file.path, href),
    [file.sourceId, file.path],
  )

  function handleLineMouseDown(event: MouseEvent<HTMLButtonElement>): void {
    if (event.shiftKey) {
      // Prevent browser text selection while extending a line range.
      event.preventDefault()
    }
  }

  if (showPreview) {
    return (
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
            guideBlocks={guideBlocks}
          />
        )}
      </section>
    )
  }

  return (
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
            citedStart !== null && citedEnd !== null && lineNum >= citedStart && lineNum <= citedEnd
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
                onClick={(event) => onLineClick(lineNum, event.shiftKey)}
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
  )
}
