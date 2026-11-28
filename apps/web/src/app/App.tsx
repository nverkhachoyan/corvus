import { Toggle } from '@base-ui/react/toggle'
import { Tooltip } from '@base-ui/react/tooltip'
import type { ArtifactKind, ArtifactSummaryDto, ThreadDto } from '@corvus/shared'
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import {
  Bird,
  Keyboard,
  Menu,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  Search,
  SquarePen,
  X,
} from 'lucide-react'
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useArtifacts, useDeleteArtifact } from '../api/artifacts.ts'
import { UNREACHABLE } from '../api/client.ts'
import { queryKeys } from '../api/keys.ts'
import { queryErrorMessage, useStatus } from '../api/status.ts'
import { useDeleteThread, useRenameThread, useThreads } from '../api/threads.ts'
import { type ChatDraft, ChatView } from '../features/chat/ChatView.tsx'
import { FileBrowserDialog, isDirRef } from '../features/files/FileBrowserDialog.tsx'
import { FilePanel } from '../features/files/FilePanel.tsx'
import { GenerateDialog, type GenerateTool } from '../features/library/GenerateDialog.tsx'
import { LibraryPanel } from '../features/library/LibraryPanel.tsx'
import { SidePanel } from '../features/library/SidePanel.tsx'
import { CommandPalette } from '../features/palette/CommandPalette.tsx'
import { ShortcutsDialog } from '../features/palette/ShortcutsDialog.tsx'
import { ReviewView } from '../features/review/ReviewView.tsx'
import { GitStatusLines } from '../features/sources/GitStatusLines.tsx'
import { SourcesView } from '../features/sources/SourcesView.tsx'
import { ThreadList } from '../features/threads/ThreadList.tsx'
import { ThreadMenu } from '../features/threads/ThreadMenu.tsx'
import { useResizableWidth } from '../lib/resize.ts'
import { useMediaQuery } from '../lib/storage.ts'
import { useTheme } from '../lib/theme.ts'
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  RAIL_DEFAULT_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  registerLayoutFocusTarget,
  useLayoutStore,
} from '../state/layout.ts'
import { formatRoute, leaveReview, navigate, useRoute } from '../state/route.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'
import { Hint } from '../ui/Hint.tsx'
import { ThemeSwitch } from '../ui/ThemeSwitch.tsx'
import { PANEL_DRAWER_QUERY, RAIL_DRAWER_QUERY } from './breakpoints.ts'
import { createQueryClient } from './queryClient.ts'

const MIN_MAIN_WIDTH = 360

export function App() {
  const [queryClient] = useState(() => {
    useLayoutStore.getState().hydrate()
    return createQueryClient()
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AppContent />
    </QueryClientProvider>
  )
}

function AppContent() {
  const queryClient = useQueryClient()
  const route = useRoute()
  const [theme, setTheme] = useTheme()
  const statusQuery = useStatus()
  const status = statusQuery.data ?? null
  const statusLoaded = statusQuery.isFetched
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null

  const threadsQuery = useThreads()
  const threads = threadsQuery.data ?? []
  const threadsLoading = threadsQuery.isPending
  const threadsError = threadsQuery.error
    ? queryErrorMessage(threadsQuery.error, "Couldn't load chats.")
    : null
  const renameThreadMutation = useRenameThread()
  const deleteThreadMutation = useDeleteThread()

  const artifactsQuery = useArtifacts()
  const deleteArtifactMutation = useDeleteArtifact()
  const artifacts = artifactsQuery.data ?? []
  const artifactsLoading = artifactsQuery.isPending
  const artifactsError = deleteArtifactMutation.error
    ? queryErrorMessage(deleteArtifactMutation.error, 'Failed to delete')
    : artifactsQuery.error
      ? queryErrorMessage(artifactsQuery.error, 'Failed to load the library')
      : null
  const [unseenArtifacts, setUnseenArtifacts] = useState(false)
  const knownArtifactIdsRef = useRef<ReadonlySet<string> | null>(null)

  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null)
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
  const collapseRail = useLayoutStore((s) => s.collapseRail)
  const openRail = useLayoutStore((s) => s.openRail)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const toggleRail = useLayoutStore((s) => s.toggleRail)
  const showPanel = useLayoutStore((s) => s.showPanel)
  const setPanelTab = useLayoutStore((s) => s.setPanelTab)
  const openRef = useLayoutStore((s) => s.openRef)
  const closeFile = useLayoutStore((s) => s.closeFile)
  const setFileViewRef = useLayoutStore((s) => s.setFileViewRef)
  const preserveFileOnNextRoute = useLayoutStore((s) => s.preserveFileOnNextRoute)
  const onRouteChange = useLayoutStore((s) => s.onRouteChange)
  const syncPanelDrawerMode = useLayoutStore((s) => s.syncPanelDrawerMode)
  const syncRailDrawerMode = useLayoutStore((s) => s.syncRailDrawerMode)
  const setRailWidth = useLayoutStore((s) => s.setRailWidth)
  const setPanelWidth = useLayoutStore((s) => s.setPanelWidth)

  const railDocked = !railDrawerMode && !railCollapsed
  const [draft, setDraft] = useState<ChatDraft | null>(null)

  const libraryVisibleRef = useRef(false)
  libraryVisibleRef.current = panelOpen && (panelTab === 'library' || fileRef === null)

  useEffect(() => {
    syncRailDrawerMode(railDrawerMode)
  }, [railDrawerMode, syncRailDrawerMode])

  useEffect(() => {
    syncPanelDrawerMode(drawerMode)
  }, [drawerMode, syncPanelDrawerMode])

  // A file belongs to the view that opened it: leaving the view closes it, unless explicitly preserved.
  const routeKey = formatRoute(route)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes
  useEffect(() => {
    onRouteChange()
    setRenaming(false)
  }, [routeKey, onRouteChange])

  const refetchStatus = useCallback(async () => {
    await statusQuery.refetch()
  }, [statusQuery.refetch])

  const invalidateArtifacts = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts })
  }, [queryClient])

  useEffect(() => {
    const next = artifactsQuery.data
    if (!next) return
    const known = knownArtifactIdsRef.current
    if (known && !libraryVisibleRef.current && next.some((a) => !known.has(a.id))) {
      setUnseenArtifacts(true)
    }
    knownArtifactIdsRef.current = new Set(next.map((a) => a.id))
  }, [artifactsQuery.data])

  const libraryVisible = panelOpen && (panelTab === 'library' || fileRef === null)
  useEffect(() => {
    if (libraryVisible) setUnseenArtifacts(false)
  }, [libraryVisible])

  const sources = status?.sources ?? []
  const providers = status?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const activeThreadId = route.view === 'chat' ? route.threadId : null
  const activeThreadListed = activeThreadId
    ? threads.find((t) => t.id === activeThreadId)
    : undefined
  const activeThreadListTitle = activeThreadListed
    ? activeThreadListed.title?.trim() || 'Untitled'
    : null

  const handleThreadCreated = useCallback(
    (created: ThreadDto) => {
      queryClient.setQueryData<ThreadDto[]>(queryKeys.threads, (prev) => [
        created,
        ...(prev ?? []).filter((t) => t.id !== created.id),
      ])
      navigate({ view: 'chat', threadId: created.id }, { replace: true })
    },
    [queryClient],
  )

  const handleTurnFinished = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.threads })
    void queryClient.invalidateQueries({ queryKey: queryKeys.status })
    invalidateArtifacts()
  }, [queryClient, invalidateArtifacts])

  const handleSelectThread = useCallback(
    (threadId: string) => {
      navigate({ view: 'chat', threadId })
      closeRail()
    },
    [closeRail],
  )

  const handleNewChat = useCallback(() => {
    navigate({ view: 'chat', threadId: null })
    closeRail()
  }, [closeRail])

  const handleOpenSources = useCallback(() => {
    navigate({ view: 'sources' })
    closeRail()
  }, [closeRail])

  const handleOpenArtifact = useCallback((artifactId: string) => {
    navigate({ view: 'review', artifactId })
  }, [])

  const handleLeaveReview = useCallback(() => {
    leaveReview()
  }, [])

  const [pendingDelete, setPendingDelete] = useState<Pick<
    ArtifactSummaryDto,
    'id' | 'title' | 'attemptCount'
  > | null>(null)
  const [pendingDeleteThread, setPendingDeleteThread] = useState<ThreadDto | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const handleRenameThread = useCallback(
    async (threadId: string, title: string) => {
      const updated = await renameThreadMutation.mutateAsync({ id: threadId, title })
      if (route.view === 'chat' && route.threadId === threadId) {
        setActiveThreadTitle(updated.title)
      }
    },
    [renameThreadMutation.mutateAsync, route],
  )

  const handleDeleteThread = useCallback((thread: ThreadDto) => {
    setPendingDeleteThread(thread)
  }, [])

  const confirmDeleteThread = useCallback(async () => {
    const thread = pendingDeleteThread
    if (!thread) return
    setPendingDeleteThread(null)
    try {
      await deleteThreadMutation.mutateAsync(thread.id)
      if (route.view === 'chat' && route.threadId === thread.id) {
        navigate({ view: 'chat', threadId: null })
      }
    } catch {
      // onError already refetches the thread list.
    }
  }, [pendingDeleteThread, deleteThreadMutation.mutateAsync, route])

  const handleDeleteArtifact = useCallback((artifact: ArtifactSummaryDto) => {
    setPendingDelete(artifact)
  }, [])

  const confirmDeleteArtifact = useCallback(async () => {
    const artifact = pendingDelete
    if (!artifact) return
    setPendingDelete(null)
    try {
      await deleteArtifactMutation.mutateAsync(artifact.id)
      if (route.view === 'review' && route.artifactId === artifact.id) {
        leaveReview()
      }
    } catch {
      // Mutation error is surfaced through artifactsError; onSettled refreshes the list.
    }
  }, [pendingDelete, deleteArtifactMutation.mutateAsync, route])

  /**
   * Hands text to the chat: the open chat when there is one, otherwise a new chat. Generate
   * sends at once; Quiz / Cards on a ref fills the composer so the request can be edited.
   */
  const handleDraft = useCallback(
    (text: string, send: boolean) => {
      setDraft({ id: Date.now(), text, send })
      if (route.view !== 'chat') navigate({ view: 'chat', threadId: null })
      if (drawerMode) showPanel(false)
    },
    [route.view, drawerMode, showPanel],
  )

  const handleGenerate = useCallback((text: string) => handleDraft(text, true), [handleDraft])

  // The Generate dialog, opened by a Library tool tile or by Quiz / Cards on an open file.
  const [generateTool, setGenerateTool] = useState<GenerateTool | null>(null)
  const handleOpenTool = useCallback(
    (kind: ArtifactKind) => setGenerateTool({ kind, topic: '' }),
    [],
  )
  const handleGenerateFromRef = useCallback(
    (kind: ArtifactKind, ref: string) => setGenerateTool({ kind, topic: ref }),
    [],
  )

  const handleDraftConsumed = useCallback(() => setDraft(null), [])

  // The large file browser. Folders always open here; a file opens here from the panel's Expand.
  const [browseRef, setBrowseRef] = useState<string | null>(null)

  const handleSelectRef = useCallback(
    (ref: string) => {
      if (isDirRef(ref)) {
        setBrowseRef(ref)
        return
      }
      openRef(ref)
    },
    [openRef],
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

  // Global workbench shortcuts: Cmd/Ctrl+K (palette), Cmd/Ctrl+B (sidebar), Cmd/Ctrl+\ (panel),
  // Alt+N (new chat), ? (shortcuts).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault()
        toggleRail()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
        if (panelAvailable) {
          event.preventDefault()
          showPanel(!panelVisible)
        }
        return
      }
      if (event.altKey && !event.metaKey && !event.ctrlKey && key === 'n') {
        event.preventDefault()
        handleNewChat()
        return
      }
      if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target
        if (
          target instanceof HTMLElement &&
          target.closest(
            'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="alertdialog"]',
          )
        ) {
          return
        }
        event.preventDefault()
        setShortcutsOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [panelAvailable, panelVisible, showPanel, handleNewChat, toggleRail])

  // Esc closes overlays on narrow screens (panel or rail drawer), otherwise the open file.
  useEffect(() => {
    if (!panelVisible && !(railDrawerMode && railOpen)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Esc in a dialog closes only the dialog.
      if (
        event.target instanceof Element &&
        event.target.closest('dialog, [role="dialog"], [role="alertdialog"]')
      ) {
        return
      }
      if (panelVisible && drawerMode) {
        showPanel(false, true)
      } else if (railDrawerMode && railOpen) {
        closeRail(true)
      } else if (panelVisible && panelTab === 'file' && fileRef !== null) {
        closeFile()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    panelVisible,
    drawerMode,
    railDrawerMode,
    railOpen,
    panelTab,
    fileRef,
    closeFile,
    showPanel,
    closeRail,
  ])

  const chatTitle =
    route.view === 'chat' && route.threadId
      ? // Blank, not "Untitled", until the chat's title is known.
        (activeThreadTitle ?? activeThreadListTitle ?? '')
      : null
  const activeThread = activeThreadListed

  function startTopBarRename(): void {
    setRenameValue(chatTitle ?? '')
    setRenaming(true)
  }

  async function commitTopBarRename(): Promise<void> {
    setRenaming(false)
    const next = renameValue.trim()
    if (!activeThreadId || !next || next === chatTitle) return
    try {
      await handleRenameThread(activeThreadId, next)
    } catch {
      // onError already refetches the thread list.
    }
  }

  return (
    <Tooltip.Provider delay={350} closeDelay={0}>
      <div
        className={[
          'app-shell',
          railResize.dragging || panelResize.dragging ? 'app-shell--resizing' : '',
          route.view === 'review' ? 'app-shell--review' : '',
        ]
          .filter(Boolean)
          .join(' ')}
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

        <aside
          id="app-left-rail"
          className={[
            'left-rail',
            railOpen ? 'left-rail--open' : '',
            railCollapsed ? 'left-rail--collapsed' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label="Navigation"
          inert={railDrawerMode ? !railOpen : railCollapsed}
        >
          <div className="rail-brand">
            <span className="wordmark">
              <span className="wordmark-mark" aria-hidden="true">
                <Bird size={14} strokeWidth={2.25} />
              </span>
              <span>Corvus</span>
            </span>
            <div className="rail-brand-actions">
              <Hint label="New chat" side="bottom">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="New chat"
                  onClick={handleNewChat}
                >
                  <SquarePen size={16} aria-hidden="true" />
                </button>
              </Hint>
              {railDrawerMode ? (
                <button
                  ref={(el) => registerLayoutFocusTarget('railClose', el)}
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Close navigation"
                  onClick={() => closeRail(true)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              ) : (
                <Hint label="Hide sidebar" side="bottom">
                  <button
                    ref={(el) => registerLayoutFocusTarget('railHide', el)}
                    type="button"
                    className="btn btn--ghost btn--icon"
                    aria-label="Hide sidebar"
                    onClick={() => collapseRail(true, true)}
                  >
                    <PanelLeftClose size={16} aria-hidden="true" />
                  </button>
                </Hint>
              )}
            </div>
          </div>

          <nav className="rail-threads" aria-label="Chats">
            <ThreadList
              threads={threads}
              activeThreadId={activeThreadId}
              loading={threadsLoading}
              error={threadsError}
              onSelectThread={handleSelectThread}
              onRenameThread={handleRenameThread}
              onDeleteThread={handleDeleteThread}
            />
          </nav>

          <div className="rail-footer">
            <GitStatusLines
              sources={sources}
              offline={statusError === UNREACHABLE}
              onSelect={handleOpenSources}
            />
            <div className="rail-footer-row">
              <ThemeSwitch value={theme} onChange={setTheme} />
              <Hint label="Keyboard shortcuts (?)" side="top" align="end">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon rail-shortcuts-btn"
                  aria-label="Keyboard shortcuts"
                  onClick={() => setShortcutsOpen(true)}
                >
                  <Keyboard size={14} aria-hidden="true" />
                </button>
              </Hint>
            </div>
          </div>
          <Hint label="Drag to resize · Double-click to reset" side="right">
            <hr
              aria-label="Resize sidebar"
              {...railResize.handleProps}
              className={
                railResize.dragging
                  ? 'resize-handle resize-handle--right resize-handle--active rail-resize-handle'
                  : 'resize-handle resize-handle--right rail-resize-handle'
              }
            />
          </Hint>
        </aside>

        <div className="app-content">
          <header className="top-bar">
            <div className="top-bar-left">
              {railDrawerMode ? (
                <button
                  ref={(el) => registerLayoutFocusTarget('railToggle', el)}
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Open navigation"
                  aria-expanded={railOpen}
                  aria-controls="app-left-rail"
                  onClick={openRail}
                >
                  <Menu size={16} aria-hidden="true" />
                </button>
              ) : (
                railCollapsed && (
                  <>
                    <Hint label="Show sidebar" side="bottom" align="start">
                      <button
                        ref={(el) => registerLayoutFocusTarget('railToggle', el)}
                        type="button"
                        className="btn btn--ghost btn--icon"
                        aria-label="Show sidebar"
                        aria-expanded={false}
                        aria-controls="app-left-rail"
                        onClick={() => collapseRail(false, true)}
                      >
                        <PanelLeft size={16} aria-hidden="true" />
                      </button>
                    </Hint>
                    <Hint label="New chat" side="bottom">
                      <button
                        type="button"
                        className="btn btn--ghost btn--icon"
                        aria-label="New chat"
                        onClick={handleNewChat}
                      >
                        <SquarePen size={16} aria-hidden="true" />
                      </button>
                    </Hint>
                  </>
                )
              )}

              <nav className="breadcrumb" aria-label="Current location">
                {route.view === 'sources' ? (
                  <span className="breadcrumb-root">Sources</span>
                ) : route.view === 'review' ? (
                  <span className="breadcrumb-root">Library</span>
                ) : renaming ? (
                  <input
                    // biome-ignore lint/a11y/noAutofocus: opened on purpose from the chat menu
                    autoFocus
                    className="top-bar-rename"
                    aria-label="Rename chat"
                    value={renameValue}
                    maxLength={200}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => void commitTopBarRename()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        setRenaming(false)
                      }
                    }}
                  />
                ) : (
                  <span className="breadcrumb-title" title={chatTitle ?? undefined}>
                    {chatTitle ?? 'New chat'}
                  </span>
                )}
              </nav>
              {activeThread && !renaming && (
                <ThreadMenu
                  onRename={startTopBarRename}
                  onDelete={() => handleDeleteThread(activeThread)}
                />
              )}
            </div>

            <div className="top-bar-right">
              <Hint label="Search chats, library and code (⌘K)" side="bottom" align="end">
                <button
                  type="button"
                  className="btn btn--ghost btn--icon"
                  aria-label="Search"
                  onClick={() => setPaletteOpen(true)}
                >
                  <Search size={16} aria-hidden="true" />
                </button>
              </Hint>
              {panelAvailable && (
                <Hint
                  label={panelVisible ? 'Hide panel' : 'Show Library'}
                  side="bottom"
                  align="end"
                >
                  <Toggle
                    ref={(el) => registerLayoutFocusTarget('panelToggle', el)}
                    pressed={panelVisible}
                    onPressedChange={(open) => showPanel(open)}
                    className={
                      panelVisible
                        ? 'btn btn--ghost btn--icon btn--toggled'
                        : 'btn btn--ghost btn--icon'
                    }
                    aria-label="Library and file panel"
                  >
                    <PanelRight size={16} aria-hidden="true" />
                    {unseenArtifacts && !panelVisible && (
                      <>
                        <span className="toggle-dot" aria-hidden="true" />
                        <span className="sr-only"> (new items)</span>
                      </>
                    )}
                  </Toggle>
                </Hint>
              )}
            </div>
          </header>

          <div className="workspace">
            <main className="main-pane">
              {route.view === 'chat' ? (
                <ChatView
                  threadId={route.threadId}
                  threadTitle={chatTitle}
                  sourceIds={sourceIds}
                  providers={providers}
                  statusLoaded={statusLoaded}
                  statusError={statusError}
                  activeRef={fileRef}
                  onSelectRef={handleSelectRef}
                  onThreadCreated={handleThreadCreated}
                  onTurnFinished={handleTurnFinished}
                  onThreadTitleChange={setActiveThreadTitle}
                  onOpenArtifact={handleOpenArtifact}
                  onGenerateFromRef={handleGenerateFromRef}
                  onArtifactsChanged={invalidateArtifacts}
                  draft={draft}
                  onDraftConsumed={handleDraftConsumed}
                />
              ) : route.view === 'review' ? (
                <ReviewView
                  artifactId={route.artifactId}
                  providers={providers}
                  sourceIds={sourceIds}
                  activeRef={fileRef}
                  onSelectRef={handleSelectRef}
                  onOpenThread={handleSelectThread}
                  onBack={handleLeaveReview}
                  onRegenerate={handleGenerateFromRef}
                  onDelete={(a) =>
                    setPendingDelete({ id: a.id, title: a.title, attemptCount: a.attempts.length })
                  }
                />
              ) : (
                <SourcesView
                  sources={sources}
                  onBrowseSource={(sourceId) => setBrowseRef(`${sourceId}:`)}
                  loading={!statusLoaded}
                  error={statusError}
                  onRefresh={refetchStatus}
                />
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
                onExpandFile={() => setBrowseRef(fileViewRef ?? fileRef)}
                onHide={() => showPanel(false, true)}
                library={
                  <LibraryPanel
                    artifacts={artifacts}
                    loading={artifactsLoading}
                    error={artifactsError}
                    activeArtifactId={route.view === 'review' ? route.artifactId : null}
                    onOpen={handleOpenArtifact}
                    onDelete={handleDeleteArtifact}
                    onOpenTool={handleOpenTool}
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
                      onGenerate={handleGenerateFromRef}
                      onAskRef={(ref) => handleDraft(`Explain \`${ref}\`: `, false)}
                      onSelectRef={handleSelectRef}
                      onEffectiveRefChange={setFileViewRef}
                    />
                  )
                }
              />
            )}
          </div>
        </div>

        {browseRef !== null && (
          <FileBrowserDialog
            key={browseRef}
            initialRef={browseRef}
            onClose={() => setBrowseRef(null)}
            onGenerate={(kind, ref) => {
              setBrowseRef(null)
              handleGenerateFromRef(kind, ref)
            }}
            onAskRef={(ref) => {
              setBrowseRef(null)
              handleDraft(`Explain \`${ref}\`: `, false)
            }}
            onDock={(ref) => {
              setBrowseRef(null)
              if (route.view === 'sources') {
                preserveFileOnNextRoute()
                navigate({ view: 'chat', threadId: null })
              }
              handleSelectRef(ref)
            }}
          />
        )}

        {generateTool && (
          <GenerateDialog
            tool={generateTool}
            sourceIds={sourceIds}
            onGenerate={handleGenerate}
            onClose={() => setGenerateTool(null)}
          />
        )}

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          threads={threads}
          artifacts={artifacts}
          sources={sources}
          theme={theme}
          onNewChat={handleNewChat}
          onSelectThread={handleSelectThread}
          onOpenArtifact={handleOpenArtifact}
          onSelectRef={(ref) => {
            if (route.view === 'sources') {
              preserveFileOnNextRoute()
              navigate({ view: 'chat', threadId: null })
            }
            handleSelectRef(ref)
          }}
          onOpenTool={handleOpenTool}
          onOpenSources={handleOpenSources}
          onTogglePanel={() => {
            if (panelAvailable) showPanel(!panelVisible)
          }}
          onToggleSidebar={() => toggleRail()}
          onSetTheme={setTheme}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />

        <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

        <ConfirmDialog
          open={pendingDeleteThread !== null}
          title={
            pendingDeleteThread
              ? `Delete "${pendingDeleteThread.title?.trim() || 'Untitled'}"?`
              : ''
          }
          description="This permanently deletes the conversation and its messages. Generated quizzes and decks stay in your library."
          confirmLabel="Delete"
          destructive
          onConfirm={() => void confirmDeleteThread()}
          onCancel={() => setPendingDeleteThread(null)}
        />

        <ConfirmDialog
          open={pendingDelete !== null}
          title={pendingDelete ? `Delete "${pendingDelete.title}"?` : ''}
          description={
            pendingDelete && pendingDelete.attemptCount > 0
              ? `This will permanently delete the item and its ${pendingDelete.attemptCount} attempts.`
              : 'This will permanently delete the item from your library.'
          }
          confirmLabel="Delete"
          destructive
          onConfirm={() => void confirmDeleteArtifact()}
          onCancel={() => setPendingDelete(null)}
        />
      </div>
    </Tooltip.Provider>
  )
}
