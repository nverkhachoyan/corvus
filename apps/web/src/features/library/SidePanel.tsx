import './library.css'
import { X } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Hint } from '../../ui/Hint.tsx'

type SidePanelProps = {
  children: ReactNode
  resizeHandleProps?: HTMLAttributes<HTMLHRElement>
  resizing?: boolean
  onHide: () => void
  tabs: ReactNode
  /** Beside the Reader and Review it is the study panel, with a chat of its own. */
  study: boolean
}

/** The Library tab's count, and a dot when a quiz or deck was saved since it was last seen. */
export function LibraryBadge({ count, unseen }: { count: number; unseen: boolean }) {
  return (
    <>
      <Badge variant="secondary" className="side-panel-count tabular h-4 px-1.5 text-[11px]">
        {count}
      </Badge>
      {unseen && (
        <span className="side-panel-dot">
          <span className="sr-only">(new)</span>
        </span>
      )}
    </>
  )
}

/** The right-hand panel beside the main view, headed by its tabs. Files open in the rail. */
export function SidePanel({
  children,
  resizeHandleProps,
  resizing,
  onHide,
  tabs,
  study,
}: SidePanelProps) {
  return (
    <aside className="side-panel" aria-label={study ? 'Study panel' : 'Library'}>
      {resizeHandleProps && (
        <Hint label="Drag to resize · Double-click to reset" side="left">
          <hr
            aria-label="Resize panel"
            {...resizeHandleProps}
            className="resize-handle resize-handle--left"
            data-active={resizing ? 'true' : undefined}
          />
        </Hint>
      )}
      <div className="side-panel-head">
        {tabs}
        {/* Docked, the top bar's toggle hides the panel. As a drawer it covers the top bar, so it
            needs its own close button. */}
        {!resizeHandleProps && (
          <Hint label={study ? 'Hide study panel' : 'Hide Library'} side="bottom" align="end">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={study ? 'Hide study panel' : 'Hide Library'}
              onClick={onHide}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </Hint>
        )}
      </div>
      <div className="side-panel-body">{children}</div>
    </aside>
  )
}
