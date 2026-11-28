import { FileText, Library, PanelRightClose, X } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'

export type PanelTab = 'library' | 'file'

type SidePanelProps = {
  tab: PanelTab
  /** The open file's ref, or null when no file is open. */
  fileRef: string | null
  artifactCount: number
  /** A quiz or deck was saved since the Library tab was last seen. */
  unseen: boolean
  library: ReactNode
  file: ReactNode
  resizeHandleProps?: HTMLAttributes<HTMLHRElement>
  resizing?: boolean
  onTabChange: (tab: PanelTab) => void
  onCloseFile: () => void
  onHide: () => void
}

function fileName(ref: string): string {
  const path = ref.slice(ref.indexOf(':') + 1).split('#')[0] ?? ref
  return (
    path
      .split('/')
      .filter((s) => s.length > 0)
      .at(-1) ?? ref
  )
}

/** The right-hand panel beside the main view: the Library, and the file a ref opened. */
export function SidePanel({
  tab,
  fileRef,
  artifactCount,
  unseen,
  library,
  file,
  resizeHandleProps,
  resizing,
  onTabChange,
  onCloseFile,
  onHide,
}: SidePanelProps) {
  const showFile = tab === 'file' && fileRef !== null

  return (
    <aside className="side-panel" aria-label="Library and file panel">
      {resizeHandleProps && (
        <hr
          aria-label="Resize panel"
          title="Drag to resize · Double-click to reset"
          {...resizeHandleProps}
          className={
            resizing
              ? 'resize-handle resize-handle--left resize-handle--active'
              : 'resize-handle resize-handle--left'
          }
        />
      )}
      <div className="side-panel-tabs">
        <div className="side-tabs" role="tablist" aria-label="Panel">
          <button
            type="button"
            role="tab"
            id="side-tab-library"
            aria-selected={!showFile}
            aria-controls="side-panel-library"
            className={showFile ? 'side-tab' : 'side-tab side-tab--active'}
            onClick={() => onTabChange('library')}
          >
            <Library size={13} aria-hidden="true" />
            <span>Library</span>
            <span className="side-tab-count mono tabular">{artifactCount}</span>
            {unseen && (
              <span className="side-tab-dot" title="New since you last looked">
                <span className="sr-only">(new)</span>
              </span>
            )}
          </button>
          {fileRef !== null && (
            <div
              className={
                showFile ? 'side-tab side-tab--active side-tab--file' : 'side-tab side-tab--file'
              }
            >
              <button
                type="button"
                role="tab"
                id="side-tab-file"
                aria-selected={showFile}
                aria-controls="side-panel-file"
                className="side-tab-file-btn"
                title={fileRef}
                onClick={() => onTabChange('file')}
              >
                <FileText size={13} aria-hidden="true" />
                <span className="mono side-tab-file-name">{fileName(fileRef)}</span>
              </button>
              <button
                type="button"
                className="side-tab-close"
                aria-label="Close file"
                title="Close file (Esc)"
                onClick={onCloseFile}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          aria-label="Hide panel"
          title="Hide panel"
          onClick={onHide}
        >
          <PanelRightClose size={16} aria-hidden="true" />
        </button>
      </div>

      <div
        className="side-panel-body"
        role="tabpanel"
        id="side-panel-library"
        aria-labelledby="side-tab-library"
        hidden={showFile}
      >
        {library}
      </div>
      {fileRef !== null && (
        <div
          className="side-panel-body"
          role="tabpanel"
          id="side-panel-file"
          aria-labelledby="side-tab-file"
          hidden={!showFile}
        >
          {file}
        </div>
      )}
    </aside>
  )
}
