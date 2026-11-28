import { Toggle } from '@base-ui/react/toggle'
import type { ThreadDto } from '@corvus/shared'
import { Menu, PanelLeft, PanelRight, Search, SquarePen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useDeleteThread, useRenameThread, useThreadDetail, useThreads } from '../api/threads.ts'
import { ThreadMenu } from '../features/threads/ThreadMenu.tsx'
import { confirm } from '../state/confirm.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { registerLayoutFocusTarget, useLayoutStore } from '../state/layout.ts'
import { formatRoute, getRoute, navigate, useRoute } from '../state/route.ts'
import { Hint } from '../ui/Hint.tsx'

type TopBarProps = {
  railDrawerMode: boolean
  unseenArtifacts: boolean
}

export function TopBar({ railDrawerMode, unseenArtifacts }: TopBarProps) {
  const route = useRoute()
  const routeKey = formatRoute(route)
  const activeThreadId = route.view === 'chat' ? route.threadId : null

  const threadsQuery = useThreads()
  const detailQuery = useThreadDetail(activeThreadId)
  const renameThreadMutation = useRenameThread()
  const deleteThreadMutation = useDeleteThread()

  const railOpen = useLayoutStore((s) => s.railOpen)
  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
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

  const panelAvailable = route.view !== 'sources'
  const panelVisible = panelAvailable && panelOpen

  function startTopBarRename(): void {
    setRenameValue(chatTitle ?? '')
    setRenaming(true)
  }

  async function commitTopBarRename(): Promise<void> {
    setRenaming(false)
    const next = renameValue.trim()
    if (!activeThreadId || !next || next === chatTitle) return
    try {
      await renameThreadMutation.mutateAsync({ id: activeThreadId, title: next })
    } catch {
      // onError already refetches the thread list.
    }
  }

  async function handleDeleteThread(thread: ThreadDto): Promise<void> {
    const confirmed = await confirm({
      title: `Delete "${thread.title?.trim() || 'Untitled'}"?`,
      description:
        'This permanently deletes the conversation and its messages. Generated quizzes and decks stay in your library.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (!confirmed) return
    try {
      await deleteThreadMutation.mutateAsync(thread.id)
      const current = getRoute()
      if (current.view === 'chat' && current.threadId === thread.id) {
        navigate({ view: 'chat', threadId: null })
      }
    } catch {
      // onError already refetches the thread list.
    }
  }

  return (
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
                  onClick={() => {
                    navigate({ view: 'chat', threadId: null })
                    closeRail()
                  }}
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
            onDelete={() => void handleDeleteThread(activeThread)}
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
          <Hint label={panelVisible ? 'Hide panel' : 'Show Library'} side="bottom" align="end">
            <Toggle
              ref={(el) => registerLayoutFocusTarget('panelToggle', el)}
              pressed={panelVisible}
              onPressedChange={(open) => showPanel(open)}
              className={
                panelVisible ? 'btn btn--ghost btn--icon btn--toggled' : 'btn btn--ghost btn--icon'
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
  )
}
