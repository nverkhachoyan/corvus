import { Tooltip } from '@base-ui/react/tooltip'
import { type ReactNode, useMemo, useState } from 'react'
import { parseRefLineRange, useFile } from '../../api/files.ts'
import { highlightCodeLines, languageFromPath, languageLabel } from '../../lib/highlight.ts'
import { shortRefLabel } from '../../lib/refs.ts'
import { HighlightedHtml } from '../../ui/HighlightedCode.tsx'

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
