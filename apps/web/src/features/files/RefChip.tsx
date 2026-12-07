import { shortRefLabel } from '@corvus/client/refs'
import { type ReactNode, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBook } from '../../api/books.ts'
import { parseRefLineRange, useFile, useFiles } from '../../api/files.ts'
import { highlightCodeLines, languageFromPath, languageLabel } from '../../lib/highlight.ts'
import { HighlightedHtml } from '../../ui/HighlightedCode.tsx'
import { filesBefore, pageAfter } from '../reader/chapter.logic.ts'
import { type BookRef, bookChipLabel, bookPreview, bookRef } from './refChip.logic.ts'

const MAX_PREVIEW_LINES = 10

function RefPreviewContent({ refString }: { refString: string }) {
  const fileQuery = useFile(refString)
  const file = fileQuery.data

  const highlighted = useMemo(() => {
    if (!file) return null
    const lang = languageFromPath(file.path)
    return {
      lines: highlightCodeLines(file.text, lang),
      langLabel: languageLabel(lang),
    }
  }, [file])

  const range = parseRefLineRange(refString)

  let sliceStart = 1
  let sliceEnd = MAX_PREVIEW_LINES
  let totalMatches = 0
  if (highlighted) {
    if (range) {
      sliceStart = Math.max(1, Math.min(range.start, highlighted.lines.length))
      sliceEnd = Math.min(
        highlighted.lines.length,
        sliceStart + MAX_PREVIEW_LINES - 1,
        Math.max(range.end, sliceStart),
      )
      totalMatches = Math.max(0, Math.min(range.end, highlighted.lines.length) - sliceStart + 1)
    } else {
      sliceStart = 1
      sliceEnd = Math.min(highlighted.lines.length, MAX_PREVIEW_LINES)
      totalMatches = highlighted.lines.length
    }
  }

  const shownCount = highlighted ? Math.max(0, sliceEnd - sliceStart + 1) : 0
  const hiddenMore = highlighted ? Math.max(0, totalMatches - shownCount) : 0

  return (
    <div className="ref-preview">
      <div className="ref-preview-head mono">
        <span className="ref-preview-path">{refString}</span>
        {highlighted?.langLabel && (
          <span className="ref-preview-lang">{highlighted.langLabel}</span>
        )}
      </div>
      {fileQuery.isError ? (
        <div className="ref-preview-state">Preview unavailable</div>
      ) : !highlighted ? (
        <div className="ref-preview-state">Loading lines…</div>
      ) : highlighted.lines.length === 0 ? (
        <div className="ref-preview-state">(empty file)</div>
      ) : (
        <div className="ref-preview-code code-viewer">
          {highlighted.lines.slice(sliceStart - 1, sliceEnd).map((lineHtml, idx) => {
            const lineNum = sliceStart + idx
            const isCited = range !== null && lineNum >= range.start && lineNum <= range.end
            return (
              <div
                key={lineNum}
                className={
                  isCited ? 'ref-preview-line ref-preview-line--cited' : 'ref-preview-line'
                }
              >
                <span className="ref-preview-num mono tabular">{lineNum}</span>
                <span className="ref-preview-text mono">
                  <HighlightedHtml html={lineHtml} />
                </span>
              </div>
            )
          })}
        </div>
      )}
      {hiddenMore > 0 && <div className="ref-preview-foot">+{hiddenMore} more lines</div>}
    </div>
  )
}

const BOOK_PLUGINS = [remarkGfm]

/** A book ref's hover: its section and page, then the passage as it reads. */
function BookPreviewContent({ refString, book }: { refString: string; book: BookRef }) {
  const preview = useBookPreview(refString, book)
  const fileQuery = useFile(refString)
  const where = [preview?.section, preview?.page != null ? `p. ${preview.page}` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="ref-preview">
      <div className="ref-preview-head">
        <span className="ref-preview-path">{where || book.path}</span>
      </div>
      {fileQuery.isError ? (
        <div className="ref-preview-state">Preview unavailable</div>
      ) : !preview ? (
        <div className="ref-preview-state">Loading passage…</div>
      ) : preview.text === null ? (
        <div className="ref-preview-state">This passage is no longer in the section.</div>
      ) : (
        <div className="ref-preview-prose markdown">
          <ReactMarkdown remarkPlugins={BOOK_PLUGINS}>{preview.text}</ReactMarkdown>
        </div>
      )}
    </div>
  )
}

/**
 * The section, page and text of a book ref, read through the shared file cache. A section often
 * opens partway down a page whose marker is in a file before it, so those are read too.
 */
function useBookPreview(refString: string, book: BookRef | null) {
  const file = useFile(book ? refString : null).data
  const bookId = book ? (refString.split(':')[0] ?? null) : null
  const chapters = useBook(bookId).data?.chapters
  const before = useMemo(
    () => (book && chapters ? filesBefore(chapters, book.path).map((f) => `${bookId}:${f}`) : []),
    [book, chapters, bookId],
  )
  const earlier = useFiles(before)
  const startPage = useMemo(() => pageAfter(earlier.map((f) => f.data?.text)), [earlier])
  return useMemo(
    () => (file && book ? bookPreview(file.text, book, startPage) : null),
    [file, book, startPage],
  )
}

/**
 * How a ref reads in a sentence: `The statx() System Call · p. 281` for a book (once its section
 * is read), `main.c:4-9` for any other file.
 */
export function useRefLabel(refString: string): string {
  const book = useMemo(() => bookRef(refString), [refString])
  const preview = useBookPreview(refString, book)
  return book ? bookChipLabel(book, preview) : shortRefLabel(refString)
}

type RefChipProps = {
  refString: string
  active: boolean
  onSelect: (ref: string) => void
  /** Custom label; defaults to `shortRefLabel(refString)`. */
  label?: string
  /** Optional extra trailing element (e.g. version tag or stale badge). */
  trailing?: ReactNode
  /** Extra CSS classes on the chip button. */
  className?: string
  /** Tooltip title override when preview is disabled. */
  title?: string
}

/**
 * Clickable citation chip with a lazy hover preview: highlighted lines for a file, the paragraph
 * itself for a book ref, whose chip is labelled by its section and page.
 */
export function RefChip({
  refString,
  active,
  onSelect,
  label,
  trailing,
  className,
  title,
}: RefChipProps) {
  const [open, setOpen] = useState(false)
  const book = useMemo(() => bookRef(refString), [refString])
  const preview = useBookPreview(refString, label === undefined ? book : null)
  const chipClass = [
    'ref-chip',
    book ? 'ref-chip--book' : '',
    active ? 'ref-chip--active' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
  const shown = label ?? (book ? bookChipLabel(book, preview) : shortRefLabel(refString))

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        delay={380}
        closeDelay={60}
        render={
          <button
            type="button"
            className={chipClass}
            onClick={() => {
              setOpen(false)
              onSelect(refString)
            }}
            aria-label={title ?? `Open ${refString}`}
          />
        }
      >
        <span className="ref-chip-text">{shown}</span>
        {trailing}
      </TooltipTrigger>
      <TooltipContent
        side="top"
        align="start"
        sideOffset={8}
        showArrow={false}
        className="ref-preview-popup block w-[min(460px,calc(100vw-24px))] max-w-none bg-popover p-0 text-popover-foreground"
      >
        {open &&
          (book ? (
            <BookPreviewContent refString={refString} book={book} />
          ) : (
            <RefPreviewContent refString={refString} />
          ))}
      </TooltipContent>
    </Tooltip>
  )
}
