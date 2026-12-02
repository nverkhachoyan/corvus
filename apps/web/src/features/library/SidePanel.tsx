import './library.css'
import { Library, X } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Hint } from '../../ui/Hint.tsx'

type SidePanelProps = {
  artifactCount: number
  /** A quiz or deck was saved since the Library was last seen. */
  unseen: boolean
  children: ReactNode
  resizeHandleProps?: HTMLAttributes<HTMLHRElement>
  resizing?: boolean
  onHide: () => void
  /** In the Reader the panel is the study panel, headed by its tabs instead of the title. */
  study?: { tabs: ReactNode }
}

/** The right-hand panel beside the main view: the Library. Files open in the rail (ADR-0007). */
export function SidePanel({
  artifactCount,
  unseen,
  children,
  resizeHandleProps,
  resizing,
  onHide,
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
        {study ? (
          study.tabs
        ) : (
          <h2 className="side-panel-title">
            <Library size={13} aria-hidden="true" />
            <span>Library</span>
            <Badge variant="secondary" className="side-panel-count tabular h-4 px-1.5 text-[11px]">
              {artifactCount}
            </Badge>
            {unseen && (
              <Hint label="New since you last looked" side="bottom">
                <span className="side-panel-dot">
                  <span className="sr-only">(new)</span>
                </span>
              </Hint>
            )}
          </h2>
        )}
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
