import './shell.css'
import type { ArtifactSummaryDto } from '@corvus/shared/artifacts'
import type { ExplorerSummaryDto } from '@corvus/shared/explorers'
import type { PodcastSummaryDto } from '@corvus/shared/podcasts'
import { Outlet } from '@tanstack/react-router'
import { type CSSProperties, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useArtifacts, useDeleteArtifact } from '../api/artifacts.ts'
import { useDueRecalls, useDueTerms, useReadingPlans } from '../api/books.ts'
import { useDeleteExplorer, useExplorers } from '../api/explorers.ts'
import { useDeletePodcast, usePodcasts } from '../api/podcasts.ts'
import { queryErrorMessage } from '../api/status.ts'
import { LibraryPanel } from '../features/library/LibraryPanel.tsx'
import { LibraryBadge, SidePanel } from '../features/library/SidePanel.tsx'
import { PodcastMiniPlayer } from '../features/podcasts/PodcastMiniPlayer.tsx'
import { CompanionPanel, CompanionTabs } from '../features/reader/CompanionPanel.tsx'
import { readingTodayCount } from '../features/reader/readingPlan.logic.ts'
import { useResizableWidth } from '../lib/resize.ts'
import { useMediaQuery } from '../lib/storage.ts'
import { useTheme } from '../lib/theme.ts'
import { useCompanionFollow } from '../state/companion.ts'
import { confirm } from '../state/confirm.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import {
  FILE_DEFAULT_WIDTH,
  FILE_MAX_WIDTH,
  FILE_MIN_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  RAIL_DEFAULT_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  useLayoutStore,
} from '../state/layout.ts'
import { usePodcastPlayerStore } from '../state/podcastPlayer.ts'
import {
  formatRoute,
  getRoute,
  hasSidePanel,
  leaveReview,
  navigate,
  useNotebookId,
  useRoute,
} from '../state/route.ts'
import { PANEL_DRAWER_QUERY, RAIL_DRAWER_QUERY } from './breakpoints.ts'
import { DialogHost } from './DialogHost.tsx'
import { Rail, type RailState } from './Rail.tsx'
import { TopBar } from './TopBar.tsx'
import { useShortcuts } from './useShortcuts.ts'

const ExplorerDialog = lazy(() =>
  import('../features/library/ExplorerDialog.tsx').then((m) => ({ default: m.ExplorerDialog })),
)

const MIN_MAIN_WIDTH = 360

export function Shell() {
  const route = useRoute()
  const notebookId = useNotebookId()
  const routeKey = formatRoute(route, notebookId)
  const [theme, setTheme] = useTheme()

  const artifactsQuery = useArtifacts()
  const dueRecallCount = useDueRecalls().data?.items.length ?? 0
  const dueTermCount = useDueTerms().data?.items.length ?? 0
  const toReadToday = readingTodayCount(useReadingPlans().data ?? [])
  const deleteArtifactMutation = useDeleteArtifact()
  const artifacts = artifactsQuery.data ?? []
  const explorersQuery = useExplorers()
  const deleteExplorerMutation = useDeleteExplorer()
  const explorers = explorersQuery.data ?? []
  const podcastsQuery = usePodcasts()
  const deletePodcastMutation = useDeletePodcast()
  const podcasts = podcastsQuery.data ?? []
  const [openExplorerId, setOpenExplorerId] = useState<string | null>(null)
  const artifactsError = deleteArtifactMutation.error
    ? queryErrorMessage(deleteArtifactMutation.error, 'Failed to delete')
    : deleteExplorerMutation.error
      ? queryErrorMessage(deleteExplorerMutation.error, 'Failed to delete')
      : deletePodcastMutation.error
        ? queryErrorMessage(deletePodcastMutation.error, 'Failed to delete')
        : artifactsQuery.error
          ? queryErrorMessage(artifactsQuery.error, 'Failed to load the library')
          : explorersQuery.error
            ? queryErrorMessage(explorersQuery.error, 'Failed to load explorers')
            : podcastsQuery.error
              ? queryErrorMessage(podcastsQuery.error, 'Failed to load audio overviews')
              : null
  const [unseenArtifacts, setUnseenArtifacts] = useState(false)
  const knownLibraryIdsRef = useRef<ReadonlySet<string> | null>(null)

  const railDrawerMode = useMediaQuery(RAIL_DRAWER_QUERY)
  const drawerMode = useMediaQuery(PANEL_DRAWER_QUERY)

  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
  const railOpen = useLayoutStore((s) => s.railOpen)
  const panelOpen = useLayoutStore((s) => s.panelOpen)
  const fileRef = useLayoutStore((s) => s.fileRef)
  const railWidth = useLayoutStore((s) => s.railWidth)
  const fileWidth = useLayoutStore((s) => s.fileWidth)
  const panelWidth = useLayoutStore((s) => s.panelWidth)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const showPanel = useLayoutStore((s) => s.showPanel)
  const onRouteChange = useLayoutStore((s) => s.onRouteChange)
  const syncPanelDrawerMode = useLayoutStore((s) => s.syncPanelDrawerMode)
  const syncRailDrawerMode = useLayoutStore((s) => s.syncRailDrawerMode)
  const setRailWidth = useLayoutStore((s) => s.setRailWidth)
  const setFileWidth = useLayoutStore((s) => s.setFileWidth)
  const setPanelWidth = useLayoutStore((s) => s.setPanelWidth)

  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const openPodcast = useDialogsStore((s) => s.openPodcast)

  const fileOpen = fileRef !== null
  // A docked rail hidden by the learner still opens to show a cited file.
  const railDocked = !railDrawerMode && (!railCollapsed || fileOpen)
  const libraryVisible = panelOpen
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
    if (!artifactsQuery.data && !explorersQuery.data && !podcastsQuery.data) return
    const nextIds = new Set<string>([
      ...(artifactsQuery.data ?? []).map((a) => `a:${a.id}`),
      ...(explorersQuery.data ?? []).map((e) => `e:${e.id}`),
      ...(podcastsQuery.data ?? []).map((p) => `p:${p.id}`),
    ])
    const known = knownLibraryIdsRef.current
    if (known && !libraryVisibleRef.current && [...nextIds].some((id) => !known.has(id))) {
      setUnseenArtifacts(true)
    }
    knownLibraryIdsRef.current = nextIds
  }, [artifactsQuery.data, explorersQuery.data, podcastsQuery.data])

  useEffect(() => {
    if (libraryVisible) setUnseenArtifacts(false)
  }, [libraryVisible])

  useShortcuts()
  useCompanionFollow(route)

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
          void leaveReview()
        }
      } catch {
        // Mutation error is surfaced through artifactsError; onSettled refreshes the list.
      }
    },
    [deleteArtifactMutation.mutateAsync],
  )

  const handleDeleteExplorer = useCallback(
    async (explorer: ExplorerSummaryDto) => {
      const confirmed = await confirm({
        title: `Delete "${explorer.title}"?`,
        description:
          explorer.pins.length > 0
            ? 'This will permanently delete the explorer. Asides it was pinned in keep their note.'
            : 'This will permanently delete the explorer from your library.',
        confirmLabel: 'Delete',
        destructive: true,
      })
      if (!confirmed) return
      try {
        await deleteExplorerMutation.mutateAsync(explorer.id)
        setOpenExplorerId((open) => (open === explorer.id ? null : open))
      } catch {
        // Surfaced through artifactsError.
      }
    },
    [deleteExplorerMutation.mutateAsync],
  )

  const handleDeletePodcast = useCallback(
    async (podcast: PodcastSummaryDto) => {
      const confirmed = await confirm({
        title: `Delete "${podcast.title}"?`,
        description: 'This will permanently delete this audio overview and its audio file.',
        confirmLabel: 'Delete',
        destructive: true,
      })
      if (!confirmed) return
      try {
        const player = usePodcastPlayerStore.getState()
        if (player.podcastId === podcast.id) player.stop()
        await deletePodcastMutation.mutateAsync(podcast.id)
        const current = getRoute()
        if (current.view === 'podcast' && current.podcastId === podcast.id) {
          void navigate({ view: 'chat', threadId: null })
        }
      } catch {
        // Refreshed via onSettled.
      }
    },
    [deletePodcastMutation.mutateAsync],
  )

  const panelAvailable = hasSidePanel(route)
  const panelVisible = panelAvailable && panelOpen
  const panelDocked = panelVisible && !drawerMode
  const measuredWidth = (selector: string) =>
    document.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0

  const railResize = useResizableWidth({
    width: railWidth,
    onWidthChange: setRailWidth,
    defaultWidth: RAIL_DEFAULT_WIDTH,
    minWidth: RAIL_MIN_WIDTH,
    maxWidth: RAIL_MAX_WIDTH,
    direction: 'right',
    getMaxWidth: () =>
      window.innerWidth - MIN_MAIN_WIDTH - (panelDocked ? measuredWidth('.side-panel') : 0),
  })

  const fileResize = useResizableWidth({
    width: fileWidth,
    onWidthChange: setFileWidth,
    defaultWidth: FILE_DEFAULT_WIDTH,
    minWidth: FILE_MIN_WIDTH,
    maxWidth: FILE_MAX_WIDTH,
    direction: 'right',
    getMaxWidth: () =>
      window.innerWidth - MIN_MAIN_WIDTH - (panelDocked ? measuredWidth('.side-panel') : 0),
  })
  const activeRailResize = fileOpen ? fileResize : railResize

  const panelResize = useResizableWidth({
    width: panelWidth,
    onWidthChange: setPanelWidth,
    defaultWidth: PANEL_DEFAULT_WIDTH,
    minWidth: PANEL_MIN_WIDTH,
    maxWidth: PANEL_MAX_WIDTH,
    direction: 'left',
    getMaxWidth: () =>
      window.innerWidth - (railDocked ? measuredWidth('#app-left-rail') : 0) - MIN_MAIN_WIDTH,
  })

  // With a file open the rail takes its own, wider width, but always leaves the main view its
  // minimum and a docked Library its minimum.
  const railWidthCss = fileOpen
    ? `clamp(${FILE_MIN_WIDTH}px, ${fileResize.width}px, calc(100vw - ${
        MIN_MAIN_WIDTH + (panelDocked ? PANEL_MIN_WIDTH : 0)
      }px))`
    : `${railResize.width}px`

  const shellStyle = {
    '--rail-width': railWidthCss,
    // What the docked rail takes from the row; 0 when collapsed or a drawer.
    '--rail-space': railDocked ? railWidthCss : '0px',
    '--panel-width': `${panelResize.width}px`,
  } as CSSProperties

  const railState: RailState = railDrawerMode
    ? railOpen
      ? 'drawer-open'
      : 'drawer-closed'
    : railCollapsed && !fileOpen
      ? 'collapsed'
      : 'open'

  const isReviewView = route.view === 'review' || route.view === 'due'
  const isStudyView = route.view === 'book' || isReviewView

  const library = (
    <LibraryPanel
      artifacts={artifacts}
      loading={artifactsQuery.isPending}
      error={artifactsError}
      activeArtifactId={route.view === 'review' ? route.artifactId : null}
      activeDueQueue={route.view === 'due'}
      onOpen={(artifactId) => navigate({ view: 'review', artifactId })}
      onOpenDueQueue={() => navigate({ view: 'due' })}
      dueRecallCount={dueRecallCount}
      dueTermCount={dueTermCount}
      readingTodayCount={toReadToday}
      onDelete={(a) => void handleDeleteArtifact(a)}
      onOpenTool={(kind) => openGenerate(kind, '')}
      onOpenAudio={() => openPodcast('')}
      podcasts={podcasts}
      activePodcastId={route.view === 'podcast' ? route.podcastId : null}
      onOpenPodcast={(podcastId) => navigate({ view: 'podcast', podcastId })}
      onDeletePodcast={(p) => void handleDeletePodcast(p)}
      onRetry={() => {
        deleteArtifactMutation.reset()
        deleteExplorerMutation.reset()
        deletePodcastMutation.reset()
        void artifactsQuery.refetch()
        void explorersQuery.refetch()
        void podcastsQuery.refetch()
      }}
      explorers={explorers}
      onOpenExplorer={setOpenExplorerId}
      onDeleteExplorer={(e) => void handleDeleteExplorer(e)}
    />
  )

  return (
    <div
      className="app-shell"
      data-view={isReviewView ? 'review' : route.view}
      data-rail={railState}
      data-panel={panelOpen ? 'open' : 'closed'}
      data-resizing={
        railResize.dragging || fileResize.dragging || panelResize.dragging ? 'true' : undefined
      }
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
        railState={railState}
        resizeHandleProps={activeRailResize.handleProps}
        resizing={activeRailResize.dragging}
      />

      <div className="app-content">
        <TopBar railDrawerMode={railDrawerMode} unseenArtifacts={unseenArtifacts} />

        <div className="workspace" inert={railDrawerMode && railOpen}>
          <main className="main-pane" inert={panelVisible && drawerMode}>
            <Outlet />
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
              resizeHandleProps={drawerMode ? undefined : panelResize.handleProps}
              resizing={panelResize.dragging}
              onHide={() => showPanel(false, true)}
              study={isStudyView}
              tabs={
                <CompanionTabs
                  view={route.view === 'book' ? 'book' : isReviewView ? 'review' : 'chat'}
                  libraryBadge={
                    <LibraryBadge
                      count={artifacts.length + explorers.length + podcasts.length}
                      unseen={unseenArtifacts}
                    />
                  }
                />
              }
            >
              <CompanionPanel
                place={
                  route.view === 'book'
                    ? { view: 'book', bookId: route.bookId }
                    : isReviewView
                      ? { view: 'review' }
                      : { view: 'chat' }
                }
                library={library}
              />
            </SidePanel>
          )}
        </div>
        <PodcastMiniPlayer />
      </div>

      {openExplorerId !== null && (
        <Suspense fallback={null}>
          <ExplorerDialog
            explorerId={openExplorerId}
            onDelete={(e) => void handleDeleteExplorer(e)}
            onClose={() => setOpenExplorerId(null)}
          />
        </Suspense>
      )}
      <DialogHost theme={theme} onSetTheme={setTheme} onOpenExplorer={setOpenExplorerId} />
    </div>
  )
}
