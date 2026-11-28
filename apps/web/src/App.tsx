import type { ArtifactKind, ArtifactSummaryDto, StatusDto, ThreadDto } from '@corvus/shared'
import { Bird, Database, Menu, MessageSquare, PanelRight, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deleteArtifact, getStatus, listArtifacts, listThreads } from './api.ts'
import { FilePanel } from './components/FilePanel.tsx'
import { LibraryPanel } from './components/LibraryPanel.tsx'
import { type PanelTab, SidePanel } from './components/SidePanel.tsx'
import { StatusRibbon } from './components/StatusRibbon.tsx'
import { ThemeSwitch } from './components/ThemeSwitch.tsx'
import { ThreadList } from './components/ThreadList.tsx'
import { generatePrompt } from './lib/artifacts.ts'
import { formatRoute, useHashRoute } from './lib/router.ts'
import { readStored, useMediaQuery, writeStored } from './lib/storage.ts'
import { useTheme } from './lib/theme.ts'
import { ChatView } from './views/ChatView.tsx'
import { ReviewView } from './views/ReviewView.tsx'
import { SourcesView } from './views/SourcesView.tsx'

const STATUS_POLL_MS = 10_000
const THREADS_POLL_MS = 3_000
const PANEL_STORAGE_KEY = 'corvus.panel'
/** Below this width the panel overlays the main view as a drawer. Matches styles.css. */
const DRAWER_QUERY = '(max-width: 1100px)'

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
  const threadsRef = useRef<ThreadDto[]>([])
  threadsRef.current = threads

  const [artifacts, setArtifacts] = useState<ArtifactSummaryDto[]>([])
  const [artifactsLoading, setArtifactsLoading] = useState(true)
  const [artifactsError, setArtifactsError] = useState<string | null>(null)
  const [unseenArtifacts, setUnseenArtifacts] = useState(false)
  const knownArtifactIdsRef = useRef<ReadonlySet<string> | null>(null)

  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null)
  const [reviewTitle, setReviewTitle] = useState<string | null>(null)
  const [railOpen, setRailOpen] = useState(false)
  const [pendingPrompt, setPendingPrompt] = useState<{ id: number; text: string } | null>(null)

  // The right panel. Docked on wide screens (open state remembered), a drawer below 1100px.
  const drawerMode = useMediaQuery(DRAWER_QUERY)
  const [panelOpen, setPanelOpen] = useState(
    () => !window.matchMedia(DRAWER_QUERY).matches && readStored(PANEL_STORAGE_KEY) !== 'closed',
  )
  const [panelTab, setPanelTab] = useState<PanelTab>('library')
  const [fileRef, setFileRef] = useState<string | null>(null)
  const libraryVisibleRef = useRef(false)
  libraryVisibleRef.current = panelOpen && (panelTab === 'library' || fileRef === null)

  useEffect(() => {
    setPanelOpen(drawerMode ? false : readStored(PANEL_STORAGE_KEY) !== 'closed')
  }, [drawerMode])

  const showPanel = useCallback(
    (open: boolean) => {
      setPanelOpen(open)
      if (!drawerMode) writeStored(PANEL_STORAGE_KEY, open ? 'open' : 'closed')
    },
    [drawerMode],
  )

  // A file belongs to the view that opened it: leaving the view closes it.
  const routeKey = formatRoute(route)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes
  useEffect(() => {
    setFileRef(null)
    setPanelTab('library')
    if (drawerMode) setPanelOpen(false)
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
    } catch (err: unknown) {
      if (isAbort(err)) return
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

  const reviewedArtifact =
    route.view === 'review' ? artifacts.find((a) => a.id === route.artifactId) : undefined
  /** The chat in context: the open thread, or the one that made the artifact under review. */
  const contextThreadId =
    route.view === 'chat' ? route.threadId : (reviewedArtifact?.threadId ?? null)
  const contextThreadTitle = contextThreadId
    ? threads.find((t) => t.id === contextThreadId)?.title?.trim() || 'Untitled'
    : null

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
    navigate({ view: 'chat', threadId: reviewedArtifact?.threadId ?? null })
  }, [navigate, reviewedArtifact])

  const handleDeleteArtifact = useCallback(
    async (artifact: ArtifactSummaryDto) => {
      const extra = artifact.attemptCount > 0 ? ` and its ${artifact.attemptCount} attempts` : ''
      if (!window.confirm(`Delete "${artifact.title}"${extra}?`)) return
      try {
        await deleteArtifact(artifact.id)
        if (route.view === 'review' && route.artifactId === artifact.id) {
          navigate({ view: 'chat', threadId: artifact.threadId })
        }
      } catch (err: unknown) {
        setArtifactsError(errorMessage(err, 'Failed to delete'))
      }
      await fetchArtifacts()
    },
    [route, navigate, fetchArtifacts],
  )

  const handleGenerate = useCallback(
    (text: string) => {
      setPendingPrompt({ id: Date.now(), text })
      navigate({ view: 'chat', threadId: null })
    },
    [navigate],
  )

  const handleGenerateFromRef = useCallback(
    (kind: ArtifactKind, ref: string) => handleGenerate(generatePrompt(kind, ref)),
    [handleGenerate],
  )

  const handlePendingPromptSent = useCallback(() => setPendingPrompt(null), [])

  const handleSelectRef = useCallback((ref: string) => {
    setFileRef(ref)
    setPanelTab('file')
    setPanelOpen(true)
  }, [])

  const handleCloseFile = useCallback(() => {
    setFileRef(null)
    setPanelTab('library')
  }, [])

  const panelAvailable = route.view !== 'sources'
  const panelVisible = panelAvailable && panelOpen

  // Esc closes the drawer on narrow screens, otherwise the open file.
  useEffect(() => {
    if (!panelVisible) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (drawerMode) setPanelOpen(false)
      else if (panelTab === 'file' && fileRef !== null) handleCloseFile()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [panelVisible, drawerMode, panelTab, fileRef, handleCloseFile])

  const chatTitle =
    route.view === 'chat' && route.threadId
      ? (activeThreadTitle ?? contextThreadTitle ?? 'Untitled')
      : null

  return (
    <div className="app-shell">
      {railOpen && (
        <button
          type="button"
          className="rail-backdrop"
          aria-label="Close navigation"
          onClick={() => setRailOpen(false)}
        />
      )}

      <aside className={railOpen ? 'left-rail left-rail--open' : 'left-rail'} aria-label="Sidebar">
        <div className="rail-brand">
          <button type="button" className="wordmark" onClick={handleNewChat}>
            <span className="wordmark-mark" aria-hidden="true">
              <Bird size={14} strokeWidth={2.25} />
            </span>
            <span>Corvus</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--icon rail-close-btn"
            aria-label="Close navigation"
            onClick={() => setRailOpen(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <nav className="rail-nav" aria-label="Main navigation">
          <button
            type="button"
            className={route.view !== 'sources' ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={route.view === 'chat' ? 'page' : undefined}
            onClick={handleNewChat}
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className={route.view === 'sources' ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={route.view === 'sources' ? 'page' : undefined}
            onClick={handleOpenSources}
          >
            <Database size={15} aria-hidden="true" />
            <span>Sources</span>
          </button>
        </nav>

        <div className="rail-action">
          <button type="button" className="btn btn--new-chat" onClick={handleNewChat}>
            <Plus size={14} aria-hidden="true" />
            <span>New chat</span>
          </button>
        </div>

        <div className="rail-threads">
          <ThreadList
            threads={threads}
            activeThreadId={contextThreadId}
            loading={threadsLoading}
            onSelectThread={handleSelectThread}
          />
        </div>

        <div className="rail-footer">
          <span className="label-mono">THEME</span>
          <ThemeSwitch value={theme} onChange={setTheme} />
        </div>
      </aside>

      <div className="app-content">
        <header className="top-bar">
          <div className="top-bar-left">
            <button
              type="button"
              className="btn btn--ghost btn--icon rail-toggle-btn"
              aria-label="Open navigation"
              onClick={() => setRailOpen(true)}
            >
              <Menu size={16} aria-hidden="true" />
            </button>

            <nav className="breadcrumb" aria-label="Current location">
              {route.view === 'sources' ? (
                <span className="breadcrumb-root">Sources</span>
              ) : route.view === 'review' ? (
                <>
                  {contextThreadId && contextThreadTitle ? (
                    <button
                      type="button"
                      className="breadcrumb-link link-button"
                      title={`Back to “${contextThreadTitle}”`}
                      onClick={handleLeaveReview}
                    >
                      {contextThreadTitle}
                    </button>
                  ) : (
                    <span className="breadcrumb-root">Review</span>
                  )}
                  {reviewTitle && (
                    <>
                      <span className="breadcrumb-sep" aria-hidden="true">
                        /
                      </span>
                      <span className="breadcrumb-leaf" title={reviewTitle}>
                        {reviewTitle}
                      </span>
                    </>
                  )}
                </>
              ) : (
                <span className="breadcrumb-root breadcrumb-title" title={chatTitle ?? undefined}>
                  {chatTitle ?? 'New chat'}
                </span>
              )}
            </nav>
          </div>

          <div className="top-bar-right">
            <StatusRibbon sources={sources} onOpenSources={handleOpenSources} />
            {panelAvailable && (
              <button
                type="button"
                className={
                  panelVisible
                    ? 'btn btn--ghost btn--icon btn--toggled'
                    : 'btn btn--ghost btn--icon'
                }
                aria-pressed={panelVisible}
                aria-label="Library and file panel"
                title={panelVisible ? 'Hide panel' : 'Show Library'}
                onClick={() => showPanel(!panelVisible)}
              >
                <PanelRight size={16} aria-hidden="true" />
                {unseenArtifacts && !panelVisible && (
                  <span className="toggle-dot" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </header>

        <div className="workspace">
          <main className="main-pane">
            {route.view === 'chat' ? (
              <ChatView
                threadId={route.threadId}
                sourceIds={sourceIds}
                providers={providers}
                statusLoaded={statusLoaded}
                activeRef={fileRef}
                onSelectRef={handleSelectRef}
                onThreadCreated={handleThreadCreated}
                onTurnFinished={handleTurnFinished}
                onThreadTitleChange={setActiveThreadTitle}
                onOpenArtifact={handleOpenArtifact}
                onArtifactsChanged={fetchArtifacts}
                pendingPrompt={pendingPrompt}
                onPendingPromptSent={handlePendingPromptSent}
              />
            ) : route.view === 'review' ? (
              <ReviewView
                artifactId={route.artifactId}
                sourceIds={sourceIds}
                activeRef={fileRef}
                onSelectRef={handleSelectRef}
                onTitleChange={setReviewTitle}
                onOpenThread={handleSelectThread}
                onBack={handleLeaveReview}
                onAttemptSubmitted={fetchArtifacts}
              />
            ) : (
              <SourcesView
                sources={sources}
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
              onClick={() => setPanelOpen(false)}
            />
          )}
          {panelVisible && (
            <SidePanel
              tab={panelTab}
              fileRef={fileRef}
              artifactCount={artifacts.length}
              unseen={unseenArtifacts}
              onTabChange={setPanelTab}
              onCloseFile={handleCloseFile}
              onHide={() => showPanel(false)}
              library={
                <LibraryPanel
                  artifacts={artifacts}
                  loading={artifactsLoading}
                  error={artifactsError}
                  contextThreadId={contextThreadId}
                  activeArtifactId={route.view === 'review' ? route.artifactId : null}
                  generateHint="Runs as a new chat, so you can watch it work."
                  onOpen={handleOpenArtifact}
                  onDelete={handleDeleteArtifact}
                  onGenerate={handleGenerate}
                />
              }
              file={
                fileRef !== null && (
                  <FilePanel refString={fileRef} onGenerate={handleGenerateFromRef} />
                )
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
