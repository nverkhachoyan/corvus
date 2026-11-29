import type { ThreadDto } from '@corvus/shared'
import { Bird, Keyboard, PanelLeftClose, SquarePen, X } from 'lucide-react'
import type { HTMLAttributes } from 'react'
import { UNREACHABLE } from '../api/client.ts'
import { stripRefRange } from '../api/files.ts'
import { queryErrorMessage, useStatus } from '../api/status.ts'
import { useDeleteThread, useRenameThread, useThreads } from '../api/threads.ts'
import { SourceTree } from '../features/sources/SourceTree.tsx'
import { ThreadList } from '../features/threads/ThreadList.tsx'
import type { ThemePreference } from '../lib/theme.ts'
import { confirm } from '../state/confirm.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { registerLayoutFocusTarget, useLayoutStore } from '../state/layout.ts'
import { getRoute, navigate, useRoute } from '../state/route.ts'
import { Hint } from '../ui/Hint.tsx'
import { ThemeSwitch } from '../ui/ThemeSwitch.tsx'

type RailProps = {
  railDrawerMode: boolean
  theme: ThemePreference
  onSetTheme: (theme: ThemePreference) => void
  resizeHandleProps: HTMLAttributes<HTMLHRElement>
  resizing: boolean
}

export function Rail({
  railDrawerMode,
  theme,
  onSetTheme,
  resizeHandleProps,
  resizing,
}: RailProps) {
  const route = useRoute()
  const statusQuery = useStatus()
  const threadsQuery = useThreads()
  const renameThreadMutation = useRenameThread()
  const deleteThreadMutation = useDeleteThread()

  const railOpen = useLayoutStore((s) => s.railOpen)
  const railCollapsed = useLayoutStore((s) => s.railCollapsed)
  const collapseRail = useLayoutStore((s) => s.collapseRail)
  const closeRail = useLayoutStore((s) => s.closeRail)
  const setShortcutsOpen = useDialogsStore((s) => s.setShortcutsOpen)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const openRef = useLayoutStore((s) => s.openRef)
  const fileRef = useLayoutStore((s) => s.fileRef)
  const fileViewRef = useLayoutStore((s) => s.fileViewRef)

  const sources = statusQuery.data?.sources ?? []
  const statusError = statusQuery.error
    ? queryErrorMessage(statusQuery.error, 'Unable to reach Corvus server')
    : null
  const threads = threadsQuery.data ?? []
  const threadsError = threadsQuery.error
    ? queryErrorMessage(threadsQuery.error, "Couldn't load chats.")
    : null
  const activeThreadId = route.view === 'chat' ? route.threadId : null
  const shownFile = fileViewRef ?? fileRef
  const activeFileRef = shownFile ? stripRefRange(shownFile) : null

  function openFile(ref: string): void {
    // The Sources page has no panel, so a file opens in the file browser there.
    if (getRoute().view === 'sources') {
      openFileBrowser(ref)
      closeRail()
      return
    }
    openRef(ref)
  }

  async function handleRenameThread(threadId: string, title: string): Promise<void> {
    await renameThreadMutation.mutateAsync({ id: threadId, title })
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

  const railState = railDrawerMode
    ? railOpen
      ? 'drawer-open'
      : 'drawer-closed'
    : railCollapsed
      ? 'collapsed'
      : 'open'

  return (
    <aside
      id="app-left-rail"
      className="left-rail"
      data-rail={railState}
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
              onClick={() => {
                navigate({ view: 'chat', threadId: null })
                closeRail()
              }}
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

      <div className="rail-body">
        <SourceTree
          sources={sources}
          loading={statusQuery.isPending}
          offline={statusError === UNREACHABLE}
          error={statusError}
          activeRef={activeFileRef}
          onOpenFile={openFile}
          onManage={() => {
            navigate({ view: 'sources' })
            closeRail()
          }}
        />
        <nav className="rail-threads" aria-label="Chats">
          <ThreadList
            threads={threads}
            activeThreadId={activeThreadId}
            loading={threadsQuery.isPending}
            error={threadsError}
            onSelectThread={(threadId) => {
              navigate({ view: 'chat', threadId })
              closeRail()
            }}
            onRenameThread={handleRenameThread}
            onDeleteThread={(thread) => void handleDeleteThread(thread)}
          />
        </nav>
      </div>

      <div className="rail-footer">
        <div className="rail-footer-row">
          <ThemeSwitch value={theme} onChange={onSetTheme} />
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
          {...resizeHandleProps}
          className="resize-handle resize-handle--right rail-resize-handle"
          data-active={resizing ? 'true' : undefined}
        />
      </Hint>
    </aside>
  )
}
