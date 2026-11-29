import './shell.css'
import type { ArtifactSummaryDto } from '@corvus/shared'
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { useArtifacts, useDeleteArtifact } from '../api/artifacts.ts'
import { queryErrorMessage } from '../api/status.ts'
import { ChatView } from '../features/chat/ChatView.tsx'
import { isDirRef } from '../features/files/FileBrowserDialog.tsx'
import { FilePanel } from '../features/files/FilePanel.tsx'
import { LibraryPanel } from '../features/library/LibraryPanel.tsx'
import { SidePanel } from '../features/library/SidePanel.tsx'
import { ReviewView } from '../features/review/ReviewView.tsx'
import { SourcesView } from '../features/sources/SourcesView.tsx'
import { useResizableWidth } from '../lib/resize.ts'
import { useMediaQuery } from '../lib/storage.ts'
import { useTheme } from '../lib/theme.ts'
import { confirm } from '../state/confirm.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { sendToChat } from '../state/draft.ts'
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  RAIL_DEFAULT_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  useLayoutStore,
} from '../state/layout.ts'
import { formatRoute, getRoute, leaveReview, navigate, useRoute } from '../state/route.ts'
import { PANEL_DRAWER_QUERY, RAIL_DRAWER_QUERY } from './breakpoints.ts'
import { DialogHost } from './DialogHost.tsx'
import { Rail } from './Rail.tsx'
import { TopBar } from './TopBar.tsx'
import { useShortcuts } from './useShortcuts.ts'

const MIN_MAIN_WIDTH = 360

export function Shell() {
  const route = useRoute()
  const routeKey = formatRoute(route)
  const [theme, setTheme] = useTheme()

  const artifactsQuery = useArtifacts()
  const deleteArtifactMutation = useDeleteArtifact()
  const artifacts = artifactsQuery.data ?? []
  const artifactsError = deleteArtifactMutation.error
    ? queryErrorMessage(deleteArtifactMutation.error, 'Failed to delete')
    : artifactsQuery.error
      ? queryErrorMessage(artifactsQuery.error, 'Failed to load the library')
      : null
  const [unseenArtifacts, setUnseenArtifacts] = useState(false)
  const knownArtifactIdsRef = useRef<ReadonlySet<string> | null>(null)

  const railDrawerMode = useMediaQuery(RAIL_DRAWER_QUERY)
  const drawerMode = useMediaQuery(PANEL_DRAWER_QUERY)

  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
  const railOpen = useLayoutStore((s) => s.railOpen)
  const panelOpen = useLayoutStore((s) => s.panelOpen)
  const panelTab = useLayoutStore((s) => s.panelTab)
  const fileRef = useLayoutStore((s) => s.fileRef)
  const fileViewRef = useLayoutStore((s) => s.fileViewRef)
  const railWidth = useLayoutStore((s) => s.railWidth)
  const panelWidth = useLayoutStore((s) => s.panelWidth)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const showPanel = useLayoutStore((s) => s.showPanel)
  const setPanelTab = useLayoutStore((s) => s.setPanelTab)
  const openRef = useLayoutStore((s) => s.openRef)
  const closeFile = useLayoutStore((s) => s.closeFile)
  const setFileViewRef = useLayoutStore((s) => s.setFileViewRef)
  const onRouteChange = useLayoutStore((s) => s.onRouteChange)
  const syncPanelDrawerMode = useLayoutStore((s) => s.syncPanelDrawerMode)
  const syncRailDrawerMode = useLayoutStore((s) => s.syncRailDrawerMode)
  const setRailWidth = useLayoutStore((s) => s.setRailWidth)
  const setPanelWidth = useLayoutStore((s) => s.setPanelWidth)

  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)

  const railDocked = !railDrawerMode && !railCollapsed
  const libraryVisible = panelOpen && (panelTab === 'library' || fileRef === null)
  const libraryVisibleRef = useRef(libraryVisible)
  libraryVisibleRef.current = libraryVisible

  useEffect(() => {
    syncRailDrawerMode(railDrawerMode)
  }, [railDrawerMode, syncRailDrawerMode])

  useEffect(() => {
    syncPanelDrawerMode(drawerMode)
  }, [drawerMode, syncPanelDrawerMode])

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes
  useEffect(() => {
    onRouteChange()
  }, [routeKey, onRouteChange])

  useEffect(() => {
    const next = artifactsQuery.data
    if (!next) return
    const known = knownArtifactIdsRef.current
    if (known && !libraryVisibleRef.current && next.some((a) => !known.has(a.id))) {
      setUnseenArtifacts(true)
    }
    knownArtifactIdsRef.current = new Set(next.map((a) => a.id))
  }, [artifactsQuery.data])

  useEffect(() => {
    if (libraryVisible) setUnseenArtifacts(false)
  }, [libraryVisible])

  useShortcuts()

  const handleSelectRef = useCallback(
    (ref: string) => {
      if (isDirRef(ref)) {
        openFileBrowser(ref)
        return
      }
      openRef(ref)
    },
    [openFileBrowser, openRef],
  )

  const handleDeleteArtifact = useCallback(
    async (artifact: Pick<ArtifactSummaryDto, 'id' | 'title' | 'attemptCount'>) => {
      const confirmed = await confirm({
        title: `Delete "${artifact.title}"?`,
        description:
          artifact.attemptCount > 0
            ? `This will permanently delete the item and its ${artifact.attemptCount} attempts.`
            : 'This will permanently delete the item from your library.',
        confirmLabel: 'Delete',
        destructive: true,
      })
      if (!confirmed) return
      try {
        await deleteArtifactMutation.mutateAsync(artifact.id)
        const current = getRoute()
        if (current.view === 'review' && current.artifactId === artifact.id) {
          leaveReview()
        }
      } catch {
        // Mutation error is surfaced through artifactsError; onSettled refreshes the list.
      }
    },
    [deleteArtifactMutation.mutateAsync],
  )

  const panelAvailable = route.view !== 'sources'
  const panelVisible = panelAvailable && panelOpen

  const railResize = useResizableWidth({
    width: railWidth,
    onWidthChange: setRailWidth,
    defaultWidth: RAIL_DEFAULT_WIDTH,
    minWidth: RAIL_MIN_WIDTH,
    maxWidth: RAIL_MAX_WIDTH,
    direction: 'right',
    getMaxWidth: () =>
      window.innerWidth -
      MIN_MAIN_WIDTH -
      (panelVisible && !drawerMode ? useLayoutStore.getState().panelWidth : 0),
  })

  const panelResize = useResizableWidth({
    width: panelWidth,
    onWidthChange: setPanelWidth,
    defaultWidth: PANEL_DEFAULT_WIDTH,
    minWidth: PANEL_MIN_WIDTH,
    maxWidth: PANEL_MAX_WIDTH,
    direction: 'left',
    getMaxWidth: () => window.innerWidth - (railDocked ? railWidth : 0) - MIN_MAIN_WIDTH,
  })

  const shellStyle = {
    '--rail-width': `${railResize.width}px`,
    // What the docked rail takes from the row; 0 when collapsed or a drawer.
    '--rail-space': railDocked ? `${railResize.width}px` : '0px',
    '--panel-width': `${panelResize.width}px`,
  } as CSSProperties

  const railState = railDrawerMode
    ? railOpen
      ? 'drawer-open'
      : 'drawer-closed'
    : railCollapsed
      ? 'collapsed'
      : 'open'

  return (
    <div
      className="app-shell"
      data-view={route.view}
      data-rail={railState}
      data-panel={panelOpen ? 'open' : 'closed'}
      data-resizing={railResize.dragging || panelResize.dragging ? 'true' : undefined}
      style={shellStyle}
    >
      {railOpen && railDrawerMode && (
        <button
          type="button"
          className="rail-backdrop"
          aria-label="Close navigation"
          onClick={() => closeRail(true)}
        />
      )}

      <Rail
        railDrawerMode={railDrawerMode}
        theme={theme}
        onSetTheme={setTheme}
        resizeHandleProps={railResize.handleProps}
        resizing={railResize.dragging}
      />

      <div className="app-content">
        <TopBar railDrawerMode={railDrawerMode} unseenArtifacts={unseenArtifacts} />

        <div className="workspace">
          <main className="main-pane">
            {route.view === 'chat' ? (
              <ChatView />
            ) : route.view === 'review' ? (
              <ReviewView artifactId={route.artifactId} />
            ) : (
              <SourcesView />
            )}
          </main>

          {panelVisible && drawerMode && (
            <button
              type="button"
              className="panel-backdrop"
              aria-label="Hide panel"
              onClick={() => showPanel(false, true)}
            />
          )}
          {panelVisible && (
            <SidePanel
              tab={panelTab}
              fileRef={fileRef}
              artifactCount={artifacts.length}
              unseen={unseenArtifacts}
              resizeHandleProps={drawerMode ? undefined : panelResize.handleProps}
              resizing={panelResize.dragging}
              onTabChange={setPanelTab}
              onCloseFile={closeFile}
              onExpandFile={() => {
                const target = fileViewRef ?? fileRef
                if (target) openFileBrowser(target)
              }}
              onHide={() => showPanel(false, true)}
              library={
                <LibraryPanel
                  artifacts={artifacts}
                  loading={artifactsQuery.isPending}
                  error={artifactsError}
                  activeArtifactId={route.view === 'review' ? route.artifactId : null}
                  onOpen={(artifactId) => navigate({ view: 'review', artifactId })}
                  onDelete={(a) => void handleDeleteArtifact(a)}
                  onOpenTool={(kind) => openGenerate(kind, '')}
                  onRetry={() => {
                    deleteArtifactMutation.reset()
                    void artifactsQuery.refetch()
                  }}
                />
              }
              file={
                fileRef !== null && (
                  <FilePanel
                    refString={fileRef}
                    onGenerate={(kind, ref) => openGenerate(kind, ref)}
                    onAskRef={(ref) => sendToChat(`Explain \`${ref}\`: `, { send: false })}
                    onSelectRef={handleSelectRef}
                    onEffectiveRefChange={setFileViewRef}
                  />
                )
              }
            />
          )}
        </div>
      </div>

      <DialogHost theme={theme} onSetTheme={setTheme} />
    </div>
  )
}
