import type { ArtifactKind, StatusDto, ThreadDto } from '@corvus/shared'
import { Bird, Database, Library, Menu, MessageSquare, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getStatus, listThreads } from './api.ts'
import { FilePanel } from './components/FilePanel.tsx'
import { StatusRibbon } from './components/StatusRibbon.tsx'
import { ThemeSwitch } from './components/ThemeSwitch.tsx'
import { ThreadList } from './components/ThreadList.tsx'
import { generatePrompt } from './lib/artifacts.ts'
import { useHashRoute } from './lib/router.ts'
import { useTheme } from './lib/theme.ts'
import { ChatView } from './views/ChatView.tsx'
import { LibraryView } from './views/LibraryView.tsx'
import { ReviewView } from './views/ReviewView.tsx'
import { SourcesView } from './views/SourcesView.tsx'

const VIEW_LABEL = { chat: 'Chat', sources: 'Sources', library: 'Library', review: 'Library' }

const STATUS_POLL_MS = 10_000
const THREADS_POLL_MS = 3_000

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

  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null)
  const [selectedRef, setSelectedRef] = useState<string | null>(null)
  const [railOpen, setRailOpen] = useState(false)
  const [reviewTitle, setReviewTitle] = useState<string | null>(null)
  const [pendingPrompt, setPendingPrompt] = useState<{ id: number; text: string } | null>(null)

  const fetchStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getStatus(signal)
      setStatus(next)
      setStatusError(null)
      setStatusLoaded(true)
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setStatusError(err instanceof Error ? err.message : 'Unable to reach Corvus server')
      setStatusLoaded(true)
    }
  }, [])

  const fetchThreads = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await listThreads(signal)
      setThreads(next)
      setThreadsLoading(false)
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setThreadsLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchStatus(controller.signal)
    void fetchThreads(controller.signal)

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
  }, [fetchStatus, fetchThreads])

  const sources = status?.sources ?? []
  const providers = status?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const activeThreadId = route.view === 'chat' ? route.threadId : null

  const currentThreadTitle = useMemo(() => {
    if (route.view === 'review') return reviewTitle
    if (route.view !== 'chat' || !route.threadId) return null
    const fromList = threads.find((t) => t.id === route.threadId)?.title
    return activeThreadTitle ?? fromList ?? 'Untitled'
  }, [route, threads, activeThreadTitle, reviewTitle])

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
  }, [fetchThreads, fetchStatus])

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

  const handleOpenLibrary = useCallback(() => {
    navigate({ view: 'library' })
    setRailOpen(false)
  }, [navigate])

  const handleOpenArtifact = useCallback(
    (artifactId: string) => navigate({ view: 'review', artifactId }),
    [navigate],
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
    setSelectedRef(ref)
  }, [])

  const handleCloseFilePanel = useCallback(() => {
    setSelectedRef(null)
  }, [])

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
            className={route.view === 'chat' ? 'nav-item nav-item--active' : 'nav-item'}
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
          <button
            type="button"
            className={
              route.view === 'library' || route.view === 'review'
                ? 'nav-item nav-item--active'
                : 'nav-item'
            }
            aria-current={route.view === 'library' ? 'page' : undefined}
            onClick={handleOpenLibrary}
          >
            <Library size={15} aria-hidden="true" />
            <span>Library</span>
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
            activeThreadId={activeThreadId}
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
              {route.view === 'review' ? (
                <button
                  type="button"
                  className="breadcrumb-root link-button"
                  onClick={handleOpenLibrary}
                >
                  Library
                </button>
              ) : (
                <span className="breadcrumb-root">{VIEW_LABEL[route.view]}</span>
              )}
              {(route.view === 'chat' || route.view === 'review') && currentThreadTitle && (
                <>
                  <span className="breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                  <span className="breadcrumb-leaf" title={currentThreadTitle}>
                    {currentThreadTitle}
                  </span>
                </>
              )}
            </nav>
          </div>

          <StatusRibbon sources={sources} onOpenSources={handleOpenSources} />
        </header>

        <div className="workspace">
          <main className="main-pane">
            {route.view === 'chat' ? (
              <ChatView
                threadId={route.threadId}
                sourceIds={sourceIds}
                providers={providers}
                statusLoaded={statusLoaded}
                activeRef={selectedRef}
                onSelectRef={handleSelectRef}
                onThreadCreated={handleThreadCreated}
                onTurnFinished={handleTurnFinished}
                onThreadTitleChange={setActiveThreadTitle}
                onOpenArtifact={handleOpenArtifact}
                pendingPrompt={pendingPrompt}
                onPendingPromptSent={handlePendingPromptSent}
              />
            ) : route.view === 'library' ? (
              <LibraryView
                onOpen={handleOpenArtifact}
                onOpenThread={handleSelectThread}
                onGenerate={handleGenerate}
              />
            ) : route.view === 'review' ? (
              <ReviewView
                artifactId={route.artifactId}
                sourceIds={sourceIds}
                activeRef={selectedRef}
                onSelectRef={handleSelectRef}
                onTitleChange={setReviewTitle}
                onOpenThread={handleSelectThread}
                onBack={handleOpenLibrary}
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

          {selectedRef !== null && (
            <FilePanel
              refString={selectedRef}
              onClose={handleCloseFilePanel}
              onGenerate={handleGenerateFromRef}
            />
          )}
        </div>
      </div>
    </div>
  )
}
