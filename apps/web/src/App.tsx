import type { StatusDto, ThreadDto } from '@corvus/shared'
import { Database, Menu, MessageSquare, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getStatus, listThreads } from './api.ts'
import { FilePanel } from './components/FilePanel.tsx'
import { StatusRibbon } from './components/StatusRibbon.tsx'
import { ThreadList } from './components/ThreadList.tsx'
import { useHashRoute } from './lib/router.ts'
import { ChatView } from './views/ChatView.tsx'
import { SourcesView } from './views/SourcesView.tsx'

const STATUS_POLL_MS = 10_000

export function App() {
  const [route, navigate] = useHashRoute()
  const [status, setStatus] = useState<StatusDto | null>(null)
  const [statusLoaded, setStatusLoaded] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)

  const [threads, setThreads] = useState<ThreadDto[]>([])
  const [threadsLoading, setThreadsLoading] = useState(true)

  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null)
  const [selectedRef, setSelectedRef] = useState<string | null>(null)
  const [railOpen, setRailOpen] = useState(false)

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

    return () => {
      controller.abort()
      window.clearInterval(intervalId)
    }
  }, [fetchStatus, fetchThreads])

  const sources = status?.sources ?? []
  const providers = status?.providers ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const activeThreadId = route.view === 'chat' ? route.threadId : null

  const currentThreadTitle = useMemo(() => {
    if (route.view !== 'chat' || !route.threadId) return null
    const fromList = threads.find((t) => t.id === route.threadId)?.title
    return activeThreadTitle ?? fromList ?? 'Untitled'
  }, [route, threads, activeThreadTitle])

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
            Corvus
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
        </nav>

        <div className="rail-action">
          <button type="button" className="btn btn--new-chat" onClick={handleNewChat}>
            <Plus size={14} aria-hidden="true" />
            <span>New chat</span>
          </button>
        </div>

        <div className="rail-threads">
          <div className="rail-section-label label-mono">THREADS</div>
          <ThreadList
            threads={threads}
            activeThreadId={activeThreadId}
            loading={threadsLoading}
            onSelectThread={handleSelectThread}
          />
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
              <span className="breadcrumb-root">{route.view === 'chat' ? 'Chat' : 'Sources'}</span>
              {route.view === 'chat' && currentThreadTitle && (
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
            <FilePanel refString={selectedRef} onClose={handleCloseFilePanel} />
          )}
        </div>
      </div>
    </div>
  )
}
