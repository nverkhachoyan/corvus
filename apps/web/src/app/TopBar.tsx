import { Menu, PanelLeft, PanelRight, Search, SquarePen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Toggle } from '@/components/ui/toggle'
import { useBook } from '../api/books.ts'
import { usePodcasts } from '../api/podcasts.ts'
import { useThreadDetail, useThreads } from '../api/threads.ts'
import { ThreadMenu } from '../features/threads/ThreadMenu.tsx'
import { ThreadSwitcher } from '../features/threads/ThreadSwitcher.tsx'
import { useThreadActions } from '../features/threads/useThreadActions.ts'
import { isImeComposing, modKey } from '../lib/platform.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { registerLayoutFocusTarget, useLayoutStore } from '../state/layout.ts'
import { formatRoute, hasSidePanel, navigate, useNotebookId, useRoute } from '../state/route.ts'
import { Hint } from '../ui/Hint.tsx'

type TopBarProps = {
  railDrawerMode: boolean
  unseenArtifacts: boolean
}

export function TopBar({ railDrawerMode, unseenArtifacts }: TopBarProps) {
  const route = useRoute()
  const bookTitle = useBook(route.view === 'book' ? route.bookId : null).data?.title
  const podcastsQuery = usePodcasts()
  const podcastTitle =
    route.view === 'podcast'
      ? podcastsQuery.data?.find((p) => p.id === route.podcastId)?.title
      : undefined
  const notebookId = useNotebookId()
  const routeKey = formatRoute(route, notebookId)
  const activeThreadId = route.view === 'chat' ? route.threadId : null

  const threadsQuery = useThreads()
  const detailQuery = useThreadDetail(activeThreadId)
  const { renameThread, deleteThread } = useThreadActions()

  const railOpen = useLayoutStore((s) => s.railOpen)
  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
  // A hidden rail still opens to show a cited file; the button returns when it hides again.
  const fileOpen = useLayoutStore((s) => s.fileRef !== null)
  const openRail = useLayoutStore((s) => s.openRail)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const collapseRail = useLayoutStore((s) => s.collapseRail)
  const panelOpen = useLayoutStore((s) => s.panelOpen)
  const showPanel = useLayoutStore((s) => s.showPanel)
  const setPaletteOpen = useDialogsStore((s) => s.setPaletteOpen)

  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  // biome-ignore lint/correctness/useExhaustiveDependencies: cancel inline rename when changing views
  useEffect(() => {
    setRenaming(false)
  }, [routeKey])

  const threads = threadsQuery.data ?? []
  const activeThread = activeThreadId ? threads.find((t) => t.id === activeThreadId) : undefined
  const activeThreadListTitle = activeThread ? activeThread.title?.trim() || 'Untitled' : null
  const activeThreadDetailTitle = detailQuery.data?.thread.title ?? null
  const chatTitle = activeThreadId ? (activeThreadDetailTitle ?? activeThreadListTitle ?? '') : null

  const panelAvailable = hasSidePanel(route)
  const companion = route.view === 'book' || route.view === 'review' || route.view === 'due'
  const panelVisible = panelAvailable && panelOpen

  function startTopBarRename(): void {
    setRenameValue(chatTitle ?? '')
    setRenaming(true)
  }

  async function commitTopBarRename(): Promise<void> {
    setRenaming(false)
    const next = renameValue.trim()
    if (!activeThreadId || !next || next === chatTitle) return
    await renameThread(activeThreadId, next)
  }

  return (
    <header className="top-bar">
      <div className="top-bar-left">
        {railDrawerMode ? (
          <Button
            ref={(el) => registerLayoutFocusTarget('railToggle', el)}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Open navigation"
            aria-expanded={railOpen}
            aria-controls="app-left-rail"
            onClick={openRail}
          >
            <Menu size={16} aria-hidden="true" />
          </Button>
        ) : (
          railCollapsed &&
          !fileOpen && (
            <Hint label="Show sidebar" side="bottom" align="start">
              <Button
                ref={(el) => registerLayoutFocusTarget('railToggle', el)}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Show sidebar"
                aria-expanded={false}
                aria-controls="app-left-rail"
                onClick={() => collapseRail(false, true)}
              >
                <PanelLeft size={16} aria-hidden="true" />
              </Button>
            </Hint>
          )
        )}

        <nav className="breadcrumb" aria-label="Current location">
          {route.view === 'sources' ? (
            <span className="breadcrumb-root">Sources</span>
          ) : route.view === 'book' ? (
            <span className="breadcrumb-root breadcrumb-book">{bookTitle ?? 'Book'}</span>
          ) : route.view === 'review' ? (
            <span className="breadcrumb-root">Library</span>
          ) : route.view === 'due' ? (
            <span className="breadcrumb-root">Daily review</span>
          ) : route.view === 'podcast' ? (
            <span className="breadcrumb-root breadcrumb-book">
              {podcastTitle ?? 'Audio overview'}
            </span>
          ) : route.view === 'pdf' ? (
            <span className="breadcrumb-root">Book from a PDF</span>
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
                if (e.key === 'Enter' && !isImeComposing(e)) e.currentTarget.blur()
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setRenaming(false)
                }
              }}
            />
          ) : (
            <ThreadSwitcher activeThreadId={activeThreadId} title={chatTitle ?? 'New chat'} />
          )}
        </nav>
        {activeThread && !renaming && (
          <ThreadMenu
            onRename={startTopBarRename}
            onDelete={() => void deleteThread(activeThread)}
          />
        )}
      </div>

      <div className="top-bar-right">
        {route.view !== 'chat' && <ThreadSwitcher activeThreadId={null} />}
        <Hint label="New chat" side="bottom" align="end">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="top-bar-new-chat"
            aria-label="New chat"
            onClick={() => {
              void navigate({ view: 'chat', threadId: null })
              closeRail()
            }}
          >
            <SquarePen size={16} aria-hidden="true" />
          </Button>
        </Hint>
        <Hint label={`Search chats, library and code (${modKey('K')})`} side="bottom" align="end">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Search"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={16} aria-hidden="true" />
          </Button>
        </Hint>
        {panelAvailable && (
          <Hint
            label={`${panelVisible ? 'Hide' : 'Show'} ${companion ? 'study panel' : 'Library'}`}
            side="bottom"
            align="end"
          >
            <Toggle
              ref={(el) => registerLayoutFocusTarget('panelToggle', el)}
              pressed={panelVisible}
              onPressedChange={(open) => showPanel(open)}
              size="sm"
              className="relative"
              aria-label={companion ? 'Study panel' : 'Library panel'}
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
  )
}
