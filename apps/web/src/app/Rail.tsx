import { isDirRef } from '@corvus/client/refs'
import './rail-sources.css'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  Bird,
  ChevronsUpDown,
  Keyboard,
  Maximize2,
  PanelLeftClose,
  Plus,
  Settings,
  Settings2,
  X,
} from 'lucide-react'
import { type HTMLAttributes, lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { stripRefRange } from '../api/files.ts'
import { UNREACHABLE } from '../api/http.ts'
import { useNotebook } from '../api/notebooks.ts'
import { queryErrorMessage, useStatus } from '../api/status.ts'
import { SourceTree } from '../features/sources/SourceTree.tsx'
import { useDialogsStore } from '../state/dialogs.ts'
import { sendToChat } from '../state/draft.ts'
import { registerLayoutFocusTarget, useLayoutStore } from '../state/layout.ts'
import { navigate, useNotebookId } from '../state/route.ts'
import { Hint } from '../ui/Hint.tsx'
import { StateLine } from '../ui/StateLine.tsx'

export type RailState = 'open' | 'collapsed' | 'drawer-open' | 'drawer-closed'

const FilePanel = lazy(() =>
  import('../features/files/FilePanel.tsx').then((m) => ({ default: m.FilePanel })),
)

type RailProps = {
  railDrawerMode: boolean
  railState: RailState
  resizeHandleProps: HTMLAttributes<HTMLHRElement>
  resizing: boolean
}

export function Rail({ railDrawerMode, railState, resizeHandleProps, resizing }: RailProps) {
  const notebookId = useNotebookId()
  const notebookName = useNotebook(notebookId)?.name ?? notebookId
  const statusQuery = useStatus()

  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
  const collapseRail = useLayoutStore((s) => s.collapseRail)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const setShortcutsOpen = useDialogsStore((s) => s.setShortcutsOpen)
  const setSettingsOpen = useDialogsStore((s) => s.setSettingsOpen)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const setAddSourceOpen = useDialogsStore((s) => s.setAddSourceOpen)
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const openRef = useLayoutStore((s) => s.openRef)
  const closeFile = useLayoutStore((s) => s.closeFile)
  const setFileViewRef = useLayoutStore((s) => s.setFileViewRef)
  const fileRef = useLayoutStore((s) => s.fileRef)
  const fileViewRef = useLayoutStore((s) => s.fileViewRef)

  const sources = statusQuery.data?.sources ?? []
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null
  const shownFile = fileViewRef ?? fileRef
  const activeFileRef = shownFile ? stripRefRange(shownFile) : null
  const [lastFileRef, setLastFileRef] = useState<string | null>(null)
  if (activeFileRef !== null && activeFileRef !== lastFileRef) setLastFileRef(activeFileRef)
  // A docked rail hidden by the learner still shows a cited file; closing it hides the rail again.
  const treeAvailable = railDrawerMode || !railCollapsed

  function manageSources(): void {
    void navigate({ view: 'sources' })
    closeRail()
  }

  function selectRef(ref: string): void {
    if (isDirRef(ref)) openFileBrowser(ref)
    else openRef(ref)
  }

  return (
    <aside
      id="app-left-rail"
      className="left-rail"
      data-rail={railState}
      data-mode={fileRef !== null ? 'file' : 'tree'}
      aria-label="Navigation"
      inert={railState === 'drawer-closed' || railState === 'collapsed'}
    >
      <div className="rail-brand">
        <Hint label="All notebooks" side="bottom" align="start">
          <Link
            to="/"
            className="wordmark rail-home"
            aria-label={`All notebooks (in ${notebookName})`}
          >
            <span className="wordmark-mark" aria-hidden="true">
              <Bird size={14} strokeWidth={2.25} />
            </span>
            <span className="rail-notebook-name">{notebookName}</span>
            <ChevronsUpDown size={14} className="rail-home-chevron" aria-hidden="true" />
          </Link>
        </Hint>
        <div className="rail-brand-actions">
          {railDrawerMode ? (
            <Button
              ref={(el) => registerLayoutFocusTarget('railClose', el)}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close navigation"
              onClick={() => closeRail(true)}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          ) : (
            <Hint label="Hide sidebar" side="bottom">
              <Button
                ref={(el) => registerLayoutFocusTarget('railHide', el)}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Hide sidebar"
                onClick={() => collapseRail(true, true)}
              >
                <PanelLeftClose size={16} aria-hidden="true" />
              </Button>
            </Hint>
          )}
        </div>
      </div>

      {fileRef !== null && (
        <section className="rail-file" aria-label="Open file">
          <div className="rail-file-bar">
            {treeAvailable ? (
              <Hint label="Back to sources (Esc)" side="bottom" align="start">
                <button
                  type="button"
                  className="rail-file-back"
                  aria-label="Back to sources"
                  onClick={closeFile}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  <span>Sources</span>
                </button>
              </Hint>
            ) : (
              <Hint label="Close file (Esc)" side="bottom" align="start">
                <button
                  type="button"
                  className="rail-file-back"
                  aria-label="Close file"
                  onClick={closeFile}
                >
                  <X size={15} aria-hidden="true" />
                  <span>Close</span>
                </button>
              </Hint>
            )}
            <Hint label="Expand" side="bottom" align="end">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Expand file"
                onClick={() => openFileBrowser(fileViewRef ?? fileRef)}
              >
                <Maximize2 size={15} aria-hidden="true" />
              </Button>
            </Hint>
          </div>
          <Suspense fallback={<StateLine className="rail-empty">Loading file…</StateLine>}>
            <FilePanel
              refString={fileRef}
              onGenerate={(kind, ref) => openGenerate(kind, ref)}
              onAskRef={(ref) => {
                sendToChat(`Explain \`${ref}\`: `, { send: false })
                closeRail()
              }}
              onSelectRef={selectRef}
              onEffectiveRefChange={setFileViewRef}
            />
          </Suspense>
        </section>
      )}

      {/* Kept mounted while a file is open, so the tree keeps its scroll and open folders. */}
      <div className="rail-tree" hidden={fileRef !== null}>
        <div className="rail-add">
          <button type="button" className="rail-add-btn" onClick={() => setAddSourceOpen(true)}>
            <span className="rail-add-icon" aria-hidden="true">
              <Plus size={14} strokeWidth={2.25} />
            </span>
            <span>Add source</span>
          </button>
        </div>

        <section className="rail-sources" aria-labelledby="rail-sources-title">
          <div className="rail-section-head">
            <h2 id="rail-sources-title" className="rail-section-title">
              Sources
            </h2>
            <Hint label="Manage sources" side="bottom" align="end">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="rail-section-btn"
                aria-label="Manage sources"
                onClick={manageSources}
              >
                <Settings2 size={14} aria-hidden="true" />
              </Button>
            </Hint>
          </div>
          <div className="rail-section-body">
            <SourceTree
              sources={sources}
              loading={statusQuery.isPending}
              offline={statusError === UNREACHABLE}
              error={statusError}
              activeRef={activeFileRef ?? lastFileRef}
              shown={fileRef === null}
              onOpenFile={openRef}
              onManage={manageSources}
              onAdd={() => setAddSourceOpen(true)}
            />
          </div>
        </section>
      </div>

      <div className="rail-footer">
        <div className="rail-footer-row">
          <Hint label="Settings" side="top" align="start">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rail-settings-btn"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={15} aria-hidden="true" />
            </Button>
          </Hint>
          <Hint label="Keyboard shortcuts (?)" side="top" align="end">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rail-shortcuts-btn"
              aria-label="Keyboard shortcuts"
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard size={14} aria-hidden="true" />
            </Button>
          </Hint>
        </div>
      </div>
      <Hint label="Drag to resize · Double-click to reset" side="right">
        <hr
          aria-label="Resize sidebar"
          {...resizeHandleProps}
          className="resize-handle resize-handle--right rail-resize-handle"
          data-active={resizing ? 'true' : undefined}
        />
      </Hint>
    </aside>
  )
}
