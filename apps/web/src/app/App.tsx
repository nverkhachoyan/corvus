import { Toggle } from '@base-ui/react/toggle'
import { Tooltip } from '@base-ui/react/tooltip'
import type { ArtifactKind, ArtifactSummaryDto, StatusDto, ThreadDto } from '@corvus/shared'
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
import {
  deleteArtifact,
  deleteThread,
  getStatus,
  listArtifacts,
  listThreads,
  UNREACHABLE,
  updateThread,
} from '../api/client.ts'
import { type ChatDraft, ChatView } from '../features/chat/ChatView.tsx'
import { FileBrowserDialog, isDirRef } from '../features/files/FileBrowserDialog.tsx'
import { FilePanel } from '../features/files/FilePanel.tsx'
import { GenerateDialog, type GenerateTool } from '../features/library/GenerateDialog.tsx'
import { LibraryPanel } from '../features/library/LibraryPanel.tsx'
import { type PanelTab, SidePanel } from '../features/library/SidePanel.tsx'
import { CommandPalette } from '../features/palette/CommandPalette.tsx'
import { ShortcutsDialog } from '../features/palette/ShortcutsDialog.tsx'
import { ReviewView } from '../features/review/ReviewView.tsx'
import { GitStatusLines } from '../features/sources/GitStatusLines.tsx'
import { SourcesView } from '../features/sources/SourcesView.tsx'
import { ThreadList } from '../features/threads/ThreadList.tsx'
import { ThreadMenu } from '../features/threads/ThreadMenu.tsx'
import { useResizableWidth } from '../lib/resize.ts'
import { formatRoute, type Route, useHashRoute } from '../lib/router.ts'
import { readStored, useMediaQuery, writeStored } from '../lib/storage.ts'
import { useTheme } from '../lib/theme.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'
import { Hint } from '../ui/Hint.tsx'
import { ThemeSwitch } from '../ui/ThemeSwitch.tsx'

const STATUS_POLL_MS = 10_000
const THREADS_POLL_MS = 3_000
const PANEL_STORAGE_KEY = 'corvus.panel'
const RAIL_STORAGE_KEY = 'corvus.rail'
const RAIL_WIDTH_STORAGE_KEY = 'corvus.railWidth'
const PANEL_WIDTH_STORAGE_KEY = 'corvus.panelWidth'
const MIN_MAIN_WIDTH = 360

/** Below this width the panel overlays the main view as a drawer. Matches styles.css. */
const DRAWER_QUERY = '(max-width: 1100px)'
/** Below this width the left rail overlays the main view as a drawer. Matches styles.css. */
const RAIL_DRAWER_QUERY = '(max-width: 820px)'

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

export function App() {
  const [route, navigate] = useHashRoute()
  const [theme, setTheme] = useTheme()
  const [status, setStatus] = useState<StatusDto | null>(null)
  const [statusLoaded, setStatusLoaded] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)

  const [threads, setThreads] = useState<ThreadDto[]>([])
  const [threadsLoading, setThreadsLoading] = useState(true)
  const [threadsError, setThreadsError] = useState<string | null>(null)
  const threadsRef = useRef<ThreadDto[]>([])
  threadsRef.current = threads

  const [artifacts, setArtifacts] = useState<ArtifactSummaryDto[]>([])
  const [artifactsLoading, setArtifactsLoading] = useState(true)
  const [artifactsError, setArtifactsError] = useState<string | null>(null)
  const [unseenArtifacts, setUnseenArtifacts] = useState(false)
  const knownArtifactIdsRef = useRef<ReadonlySet<string> | null>(null)

  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null)
  const railDrawerMode = useMediaQuery(RAIL_DRAWER_QUERY)
  const [railOpen, setRailOpen] = useState(false)
  const railToggleRef = useRef<HTMLButtonElement | null>(null)
  const railCloseRef = useRef<HTMLButtonElement | null>(null)
  const railHideRef = useRef<HTMLButtonElement | null>(null)
  // Docked rail on wide screens: collapsible, remembered. Below 820px it is a drawer instead.
  const [railCollapsed, setRailCollapsed] = useState(
    () => readStored(RAIL_STORAGE_KEY) === 'collapsed',
  )
  const railDocked = !railDrawerMode && !railCollapsed
  const panelToggleRef = useRef<HTMLButtonElement | null>(null)
  const [draft, setDraft] = useState<ChatDraft | null>(null)

  useEffect(() => {
    if (!railDrawerMode) setRailOpen(false)
  }, [railDrawerMode])

  const closeRail = useCallback((restoreFocus = false) => {
    setRailOpen(false)
    if (restoreFocus) {
      requestAnimationFrame(() => railToggleRef.current?.focus())
    }
  }, [])

  // The right panel. Docked on wide screens (open state remembered), a drawer below 1100px.
  const drawerMode = useMediaQuery(DRAWER_QUERY)
  const [panelOpen, setPanelOpen] = useState(
    () => !window.matchMedia(DRAWER_QUERY).matches && readStored(PANEL_STORAGE_KEY) !== 'closed',
  )
  const [panelTab, setPanelTab] = useState<PanelTab>('library')
  const [fileRef, setFileRef] = useState<string | null>(null)
  // What the open file's actions target (its selected lines, say), so Expand keeps them.
  const [fileViewRef, setFileViewRef] = useState<string | null>(null)
  const libraryVisibleRef = useRef(false)
  libraryVisibleRef.current = panelOpen && (panelTab === 'library' || fileRef === null)

  useEffect(() => {
    setPanelOpen(drawerMode ? false : readStored(PANEL_STORAGE_KEY) !== 'closed')
  }, [drawerMode])

  const showPanel = useCallback(
    (open: boolean, restoreFocus = false) => {
      setPanelOpen(open)
      if (open && railDrawerMode) setRailOpen(false)
      if (!drawerMode) writeStored(PANEL_STORAGE_KEY, open ? 'open' : 'closed')
      if (!open && drawerMode && restoreFocus) {
        requestAnimationFrame(() => panelToggleRef.current?.focus())
      }
    },
    [drawerMode, railDrawerMode],
  )

  const collapseRail = useCallback((collapsed: boolean, restoreFocus = false) => {
    setRailCollapsed(collapsed)
    writeStored(RAIL_STORAGE_KEY, collapsed ? 'collapsed' : 'open')
    // The button pressed goes away, so focus moves to its counterpart.
    if (restoreFocus) {
      requestAnimationFrame(() => (collapsed ? railToggleRef : railHideRef).current?.focus())
    }
  }, [])

  const openRail = useCallback(() => {
    if (drawerMode) setPanelOpen(false)
    setRailOpen(true)
    requestAnimationFrame(() => railCloseRef.current?.focus())
  }, [drawerMode])

  // A file belongs to the view that opened it: leaving the view closes it, unless explicitly preserved.
  const routeKey = formatRoute(route)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const preserveFileRef = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes
  useEffect(() => {
    if (preserveFileRef.current) {
      preserveFileRef.current = false
      return
    }
    setFileRef(null)
    setPanelTab('library')
    if (drawerMode) setPanelOpen(false)
    // A drawer left open would cover the view you just moved to (browser back, the palette).
    setRailOpen(false)
    setRenaming(false)
  }, [routeKey])

  const fetchStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      setStatus(await getStatus(signal))
      setStatusError(null)
      setStatusLoaded(true)
    } catch (err: unknown) {
      if (isAbort(err)) return
      setStatusError(errorMessage(err, 'Unable to reach Corvus server'))
      setStatusLoaded(true)
    }
  }, [])

  const fetchThreads = useCallback(async (signal?: AbortSignal) => {
    try {
      setThreads(await listThreads(signal))
      setThreadsError(null)
    } catch (err: unknown) {
      if (isAbort(err)) return
      setThreadsError(errorMessage(err, "Couldn't load chats."))
    }
    setThreadsLoading(false)
  }, [])

  const fetchArtifacts = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await listArtifacts(signal)
      const known = knownArtifactIdsRef.current
      if (known && !libraryVisibleRef.current && next.some((a) => !known.has(a.id))) {
        setUnseenArtifacts(true)
      }
      knownArtifactIdsRef.current = new Set(next.map((a) => a.id))
      setArtifacts(next)
      setArtifactsError(null)
    } catch (err: unknown) {
      if (isAbort(err)) return
      setArtifactsError(errorMessage(err, 'Failed to load the library'))
    }
    setArtifactsLoading(false)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchStatus(controller.signal)
    void fetchThreads(controller.signal)
    void fetchArtifacts(controller.signal)

    const intervalId = window.setInterval(() => {
      void fetchStatus()
    }, STATUS_POLL_MS)
    // Turns keep running when you leave their thread; refresh the list until they finish.
    const threadsIntervalId = window.setInterval(() => {
      if (threadsRef.current.some((t) => t.running)) void fetchThreads()
    }, THREADS_POLL_MS)

    return () => {
      controller.abort()
      window.clearInterval(intervalId)
      window.clearInterval(threadsIntervalId)
    }
  }, [fetchStatus, fetchThreads, fetchArtifacts])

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

  // Where Review returns to: the last chat or page you were on before opening it.
  const lastOutsideReviewRef = useRef<Route>({ view: 'chat', threadId: null })
  if (route.view !== 'review') lastOutsideReviewRef.current = route

  const handleThreadCreated = useCallback(
    (created: ThreadDto) => {
      setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)])
      navigate({ view: 'chat', threadId: created.id }, { replace: true })
    },
    [navigate],
  )

  const handleTurnFinished = useCallback(() => {
    void fetchThreads()
    void fetchStatus()
    void fetchArtifacts()
  }, [fetchThreads, fetchStatus, fetchArtifacts])

  const handleSelectThread = useCallback(
    (threadId: string) => {
      navigate({ view: 'chat', threadId })
      setRailOpen(false)
    },
    [navigate],
  )

  const handleNewChat = useCallback(() => {
    navigate({ view: 'chat', threadId: null })
    setRailOpen(false)
  }, [navigate])

  const handleOpenSources = useCallback(() => {
    navigate({ view: 'sources' })
    setRailOpen(false)
  }, [navigate])

  const handleOpenArtifact = useCallback(
    (artifactId: string) => navigate({ view: 'review', artifactId }),
    [navigate],
  )

  const handleLeaveReview = useCallback(() => {
    navigate(lastOutsideReviewRef.current)
  }, [navigate])

  const [pendingDelete, setPendingDelete] = useState<Pick<
    ArtifactSummaryDto,
    'id' | 'title' | 'attemptCount'
  > | null>(null)
  const [pendingDeleteThread, setPendingDeleteThread] = useState<ThreadDto | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const handleRenameThread = useCallback(
    async (threadId: string, title: string) => {
      const updated = await updateThread(threadId, { title })
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)))
      if (route.view === 'chat' && route.threadId === threadId) {
        setActiveThreadTitle(updated.title)
      }
    },
    [route],
  )

  const handleDeleteThread = useCallback((thread: ThreadDto) => {
    setPendingDeleteThread(thread)
  }, [])

  const confirmDeleteThread = useCallback(async () => {
    const thread = pendingDeleteThread
    if (!thread) return
    setPendingDeleteThread(null)
    try {
      await deleteThread(thread.id)
      setThreads((prev) => prev.filter((t) => t.id !== thread.id))
      if (route.view === 'chat' && route.threadId === thread.id) {
        navigate({ view: 'chat', threadId: null })
      }
    } catch {
      await fetchThreads()
    }
  }, [pendingDeleteThread, route, navigate, fetchThreads])

  const handleDeleteArtifact = useCallback((artifact: ArtifactSummaryDto) => {
    setPendingDelete(artifact)
  }, [])

  const confirmDeleteArtifact = useCallback(async () => {
    const artifact = pendingDelete
    if (!artifact) return
    setPendingDelete(null)
    try {
      await deleteArtifact(artifact.id)
      if (route.view === 'review' && route.artifactId === artifact.id) {
        navigate(lastOutsideReviewRef.current)
      }
    } catch (err: unknown) {
      setArtifactsError(errorMessage(err, 'Failed to delete'))
    }
    await fetchArtifacts()
  }, [pendingDelete, route, navigate, fetchArtifacts])

  /**
   * Hands text to the chat: the open chat when there is one, otherwise a new chat. Generate
   * sends at once; Quiz / Cards on a ref fills the composer so the request can be edited.
   */
  const handleDraft = useCallback(
    (text: string, send: boolean) => {
      setDraft({ id: Date.now(), text, send })
      if (route.view !== 'chat') navigate({ view: 'chat', threadId: null })
      if (drawerMode) setPanelOpen(false)
    },
    [route.view, navigate, drawerMode],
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
      setFileRef(ref)
      setPanelTab('file')
      if (railDrawerMode) setRailOpen(false)
      setPanelOpen(true)
    },
    [railDrawerMode],
  )

  const handleCloseFile = useCallback(() => {
    setFileRef(null)
    setPanelTab('library')
  }, [])

  const panelAvailable = route.view !== 'sources'
  const panelVisible = panelAvailable && panelOpen

  const railResize = useResizableWidth({
    storageKey: RAIL_WIDTH_STORAGE_KEY,
    defaultWidth: 248,
    minWidth: 200,
    maxWidth: 380,
    direction: 'right',
    getMaxWidth: () =>
      window.innerWidth -
      MIN_MAIN_WIDTH -
      (panelVisible && !drawerMode ? panelWidthRef.current : 0),
  })

  const panelResize = useResizableWidth({
    storageKey: PANEL_WIDTH_STORAGE_KEY,
    defaultWidth: 420,
    minWidth: 320,
    maxWidth: 680,
    direction: 'left',
    getMaxWidth: () => window.innerWidth - (railDocked ? railResize.width : 0) - MIN_MAIN_WIDTH,
  })

  const panelWidthRef = useRef(panelResize.width)
  panelWidthRef.current = panelResize.width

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
        if (railDrawerMode) {
          if (railOpen) closeRail(true)
          else openRail()
        } else {
          collapseRail(!railCollapsed)
        }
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
  }, [
    panelAvailable,
    panelVisible,
    showPanel,
    handleNewChat,
    railDrawerMode,
    railOpen,
    railCollapsed,
    closeRail,
    openRail,
    collapseRail,
  ])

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
        handleCloseFile()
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
    handleCloseFile,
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
      await fetchThreads()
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
                  ref={railCloseRef}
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
                    ref={railHideRef}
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
                  ref={railToggleRef}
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
                        ref={railToggleRef}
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
                    ref={panelToggleRef}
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
                  onArtifactsChanged={fetchArtifacts}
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
                  onAttemptSubmitted={fetchArtifacts}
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
                  onRefresh={() => fetchStatus()}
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
                onCloseFile={handleCloseFile}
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
                    onRetry={() => void fetchArtifacts()}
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
                preserveFileRef.current = true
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
              preserveFileRef.current = true
              navigate({ view: 'chat', threadId: null })
            }
            handleSelectRef(ref)
          }}
          onOpenTool={handleOpenTool}
          onOpenSources={handleOpenSources}
          onTogglePanel={() => {
            if (panelAvailable) showPanel(!panelVisible)
          }}
          onToggleSidebar={() => {
            if (railDrawerMode) openRail()
            else collapseRail(!railCollapsed)
          }}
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
