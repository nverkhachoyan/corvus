import { Tabs } from '@base-ui/react/tabs'
import { FileText, Library, Maximize2, PanelRightClose, X } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { Hint } from './Hint.tsx'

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
  /** Opens the open file in the large file browser. */
  onExpandFile: () => void
  onHide: () => void
}

function fileName(ref: string): string {
  const colonIdx = ref.indexOf(':')
  const sourceId = colonIdx >= 0 ? ref.slice(0, colonIdx) : ref
  const path = colonIdx >= 0 ? (ref.slice(colonIdx + 1).split('#')[0] ?? '') : ref
  const parts = path.split('/').filter((s) => s.length > 0)
  const leaf = parts.at(-1)
  if (!leaf) return `${sourceId}/`
  return path.endsWith('/') ? `${leaf}/` : leaf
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
  onExpandFile,
  onHide,
}: SidePanelProps) {
  const showFile = tab === 'file' && fileRef !== null
  const activeTab: PanelTab = showFile ? 'file' : 'library'

  return (
    <aside className="side-panel" aria-label="Library and file panel">
      {resizeHandleProps && (
        <Hint label="Drag to resize · Double-click to reset" side="left">
          <hr
            aria-label="Resize panel"
            {...resizeHandleProps}
            className={
              resizing
                ? 'resize-handle resize-handle--left resize-handle--active'
                : 'resize-handle resize-handle--left'
            }
          />
        </Hint>
      )}
      <Tabs.Root
        className="side-panel-tabs-root"
        value={activeTab}
        onValueChange={(next) => {
          if (next === 'library' || next === 'file') onTabChange(next)
        }}
      >
        <div className="side-panel-tabs">
          <Tabs.List className="side-tabs" aria-label="Panel">
            <Tabs.Tab
              value="library"
              id="side-tab-library"
              className={showFile ? 'side-tab' : 'side-tab side-tab--active'}
            >
              <Library size={13} aria-hidden="true" />
              <span>Library</span>
              <span className="side-tab-count mono tabular">{artifactCount}</span>
              {unseen && (
                <Hint label="New since you last looked" side="bottom">
                  <span className="side-tab-dot">
                    <span className="sr-only">(new)</span>
                  </span>
                </Hint>
              )}
            </Tabs.Tab>
            {fileRef !== null && (
              <div
                className={
                  showFile ? 'side-tab side-tab--active side-tab--file' : 'side-tab side-tab--file'
                }
              >
                <Tabs.Tab
                  value="file"
                  id="side-tab-file"
                  className="side-tab-file-btn"
                  title={fileRef}
                >
                  <FileText size={13} aria-hidden="true" />
                  <span className="mono side-tab-file-name">{fileName(fileRef)}</span>
                </Tabs.Tab>
                <Hint label="Close file (Esc)" side="bottom">
                  <button
                    type="button"
                    className="side-tab-close"
                    aria-label="Close file"
                    onClick={onCloseFile}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </Hint>
              </div>
            )}
          </Tabs.List>
          {showFile && (
            <Hint label="Expand" side="bottom">
              <button
                type="button"
                className="btn btn--ghost btn--icon side-panel-expand"
                aria-label="Expand file"
                onClick={onExpandFile}
              >
                <Maximize2 size={15} aria-hidden="true" />
              </button>
            </Hint>
          )}
          <Hint label="Hide panel" side="bottom" align="end">
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="Hide panel"
              onClick={onHide}
            >
              {/* As a drawer (no resize handle) the panel covers the view, so it closes like one. */}
              {resizeHandleProps ? (
                <PanelRightClose size={16} aria-hidden="true" />
              ) : (
                <X size={18} aria-hidden="true" />
              )}
            </button>
          </Hint>
        </div>

        <Tabs.Panel value="library" keepMounted className="side-panel-body">
          {library}
        </Tabs.Panel>
        {fileRef !== null && (
          <Tabs.Panel value="file" keepMounted className="side-panel-body">
            {file}
          </Tabs.Panel>
        )}
      </Tabs.Root>
    </aside>
  )
}
