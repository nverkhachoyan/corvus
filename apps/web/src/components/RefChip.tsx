import { Tooltip } from '@base-ui/react/tooltip'
import type { FileDto } from '@corvus/shared'
import { FileText } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { getFile } from '../api.ts'
import { highlightCodeLines, languageFromPath, languageLabel } from '../lib/highlight.ts'
import { shortRefLabel } from '../lib/refs.ts'
import { HighlightedHtml } from './HighlightedCode.tsx'

const MAX_CACHE_ENTRIES = 48
const MAX_PREVIEW_LINES = 10

type CachedPreview = {
  file: FileDto
  lines: string[]
  langLabel: string | null
}

const previewCache = new Map<string, CachedPreview>()

function cacheKey(ref: string): string {
  const hashIdx = ref.indexOf('#')
  return hashIdx >= 0 ? ref.slice(0, hashIdx) : ref
}

function getCached(ref: string): CachedPreview | undefined {
  const key = cacheKey(ref)
  const hit = previewCache.get(key)
  if (hit) {
    // Refresh LRU order.
    previewCache.delete(key)
    previewCache.set(key, hit)
  }
  return hit
}

function setCached(ref: string, value: CachedPreview): void {
  const key = cacheKey(ref)
  previewCache.delete(key)
  previewCache.set(key, value)
  if (previewCache.size > MAX_CACHE_ENTRIES) {
    const oldest = previewCache.keys().next().value
    if (oldest !== undefined) previewCache.delete(oldest)
  }
}

function parseLineRange(ref: string): { start: number; end: number } | null {
  const match = /#L([1-9]\d*)(?:-L?([1-9]\d*))?$/.exec(ref)
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : start
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null
  return { start, end }
}

function RefPreviewContent({ refString }: { refString: string }) {
  const [entry, setEntry] = useState<CachedPreview | null>(() => getCached(refString) ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const cached = getCached(refString)
    if (cached) {
      setEntry(cached)
      setFailed(false)
      return
    }
    const controller = new AbortController()
    setFailed(false)
    getFile(refString, controller.signal)
      .then((file) => {
        const lang = languageFromPath(file.path)
        const next: CachedPreview = {
          file,
          lines: highlightCodeLines(file.text, lang),
          langLabel: languageLabel(lang),
        }
        setCached(refString, next)
        setEntry(next)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setFailed(true)
      })
    return () => controller.abort()
  }, [refString])

  const range = parseLineRange(refString)

  let sliceStart = 1
  let sliceEnd = MAX_PREVIEW_LINES
  let totalMatches = 0
  if (entry) {
    if (range) {
      sliceStart = Math.max(1, Math.min(range.start, entry.lines.length))
      sliceEnd = Math.min(
        entry.lines.length,
        sliceStart + MAX_PREVIEW_LINES - 1,
        Math.max(range.end, sliceStart),
      )
      totalMatches = Math.max(0, Math.min(range.end, entry.lines.length) - sliceStart + 1)
    } else {
      sliceStart = 1
      sliceEnd = Math.min(entry.lines.length, MAX_PREVIEW_LINES)
      totalMatches = entry.lines.length
    }
  }

  const shownCount = entry ? Math.max(0, sliceEnd - sliceStart + 1) : 0
  const hiddenMore = entry ? Math.max(0, totalMatches - shownCount) : 0

  return (
    <div className="ref-preview">
      <div className="ref-preview-head mono">
        <span className="ref-preview-path">{refString}</span>
        {entry?.langLabel && <span className="ref-preview-lang">{entry.langLabel}</span>}
      </div>
      {failed ? (
        <div className="ref-preview-state mono">Preview unavailable</div>
      ) : !entry ? (
        <div className="ref-preview-state mono">Loading lines…</div>
      ) : entry.lines.length === 0 ? (
        <div className="ref-preview-state mono">(empty file)</div>
      ) : (
        <div className="ref-preview-code code-viewer">
          {entry.lines.slice(sliceStart - 1, sliceEnd).map((lineHtml, idx) => {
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
      <div className="ref-preview-foot mono">
        {hiddenMore > 0 ? `+${hiddenMore} more lines · ` : ''}Click to open in File panel
      </div>
    </div>
  )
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

/** Clickable citation chip with a lazy, syntax-highlighted hover preview. */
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
  const chipClass = ['ref-chip', active ? 'ref-chip--active' : '', className ?? '']
    .filter(Boolean)
    .join(' ')

  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger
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
        <FileText size={11} aria-hidden="true" className="ref-chip-icon" />
        <span className="ref-chip-text">{label ?? shortRefLabel(refString)}</span>
        {trailing}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className="ref-preview-positioner"
        >
          <Tooltip.Popup className="ref-preview-popup">
            {open && <RefPreviewContent refString={refString} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
