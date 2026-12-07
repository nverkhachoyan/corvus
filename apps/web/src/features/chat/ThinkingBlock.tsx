import './thinking.css'
import { expandBareRanges } from '@corvus/client/refs'
import { type ThinkingSegment, thoughtLabel } from '@corvus/client/thinking'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Shimmer } from '@/components/ai-elements/shimmer'
import { useLayoutStore } from '../../state/layout.ts'
import { Markdown } from '../../ui/Markdown.tsx'

/**
 * One stretch of the model's reasoning in the answer. While it streams, a "Thinking" label over
 * its last few lines, in small muted text; tapping shows the rest. Once over, one muted line
 * (`Thought for 14s`) that expands to the whole reasoning, with refs as chips.
 */
export function ThinkingBlock({
  segment,
  live,
  sourceIds,
  onSelectRef,
}: {
  segment: ThinkingSegment
  /** Whether this segment is still streaming. */
  live: boolean
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const activeRef = useLayoutStore((s) => s.fileRef)
  const showBody = live || expanded
  const Chevron = expanded ? ChevronDown : ChevronRight
  return (
    <div
      className="thinking"
      data-live={live ? '' : undefined}
      data-expanded={expanded ? '' : undefined}
    >
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <Chevron size={13} aria-hidden="true" />
        {live ? (
          <Shimmer duration={3}>Thinking</Shimmer>
        ) : (
          <span>{thoughtLabel(segment.durationMs)}</span>
        )}
      </button>
      {showBody && (
        // While it streams and is folded, the body shows its tail; a tap anywhere opens it all.
        // biome-ignore lint/a11y/noStaticElementInteractions: the toggle button above is the keyboard path
        // biome-ignore lint/a11y/useKeyWithClickEvents: the toggle button above is the keyboard path
        <div
          className="thinking-body"
          onClick={live && !expanded ? () => setExpanded(true) : undefined}
        >
          <div className="thinking-text">
            <Markdown
              content={expandBareRanges(segment.text, sourceIds)}
              sourceIds={sourceIds}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
          </div>
        </div>
      )}
    </div>
  )
}
