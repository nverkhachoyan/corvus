import './thread-switcher.css'
import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { ChevronDown, MessagesSquare, SquarePen, X } from 'lucide-react'
import { useState } from 'react'
import { queryErrorMessage } from '../../api/status.ts'
import { useThreads } from '../../api/threads.ts'
import { RAIL_DRAWER_QUERY } from '../../app/breakpoints.ts'
import { useMediaQuery } from '../../lib/storage.ts'
import { navigate } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { ThreadList } from './ThreadList.tsx'
import { useThreadActions } from './useThreadActions.ts'

type ThreadSwitcherProps = {
  /** The open chat, highlighted in the list; null on a new chat or another view. */
  activeThreadId: string | null
  /**
   * The open chat's title: the trigger is then the title itself. Without one the trigger
   * is a Chats icon button (Review, Sources).
   */
  title?: string
}

/** The chat list behind the top bar title: a popover, or a bottom sheet on a phone. */
export function ThreadSwitcher({ activeThreadId, title }: ThreadSwitcherProps) {
  const [open, setOpen] = useState(false)
  const sheet = useMediaQuery(RAIL_DRAWER_QUERY)
  const threadsQuery = useThreads()
  const { renameThread, deleteThread } = useThreadActions()

  const threads = threadsQuery.data ?? []
  const error = threadsQuery.error
    ? queryErrorMessage(threadsQuery.error, "Couldn't load chats.")
    : null
  const elsewhereRunning = threads.some((t) => t.running && t.id !== activeThreadId)

  function go(threadId: string | null): void {
    setOpen(false)
    navigate({ view: 'chat', threadId })
  }

  const runningDot = elsewhereRunning && (
    <span className="streaming-dot switcher-dot" aria-hidden="true" />
  )

  const triggerContent =
    title !== undefined ? (
      <>
        <span className="switcher-title">{title}</span>
        <ChevronDown size={14} aria-hidden="true" className="switcher-chevron" />
        {runningDot}
      </>
    ) : (
      <>
        <MessagesSquare size={16} aria-hidden="true" />
        {runningDot}
      </>
    )
  const triggerClass =
    title !== undefined ? 'switcher-trigger' : 'btn btn--ghost btn--icon switcher-icon-trigger'
  const triggerLabel = `${title !== undefined ? `${title}, switch chat` : 'Switch chat'}${
    elsewhereRunning ? ' (a chat is answering)' : ''
  }`

  const content = (
    <>
      <div className="switcher-head">
        <span className="switcher-heading">Chats</span>
        <button type="button" className="btn btn--ghost switcher-new" onClick={() => go(null)}>
          <SquarePen size={14} aria-hidden="true" />
          New chat
        </button>
        {sheet && (
          <Dialog.Close className="btn btn--ghost btn--icon" aria-label="Close">
            <X size={16} aria-hidden="true" />
          </Dialog.Close>
        )}
      </div>
      <nav className="switcher-list" aria-label="Chats">
        <ThreadList
          threads={threads}
          activeThreadId={activeThreadId}
          loading={threadsQuery.isPending}
          error={error}
          onSelectThread={(id) => go(id)}
          onRenameThread={renameThread}
          onDeleteThread={(thread) => {
            setOpen(false)
            void deleteThread(thread)
          }}
        />
      </nav>
    </>
  )

  if (sheet) {
    return (
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger
          className={triggerClass}
          aria-label={triggerLabel}
          data-has-title={title !== undefined ? 'true' : undefined}
        >
          {triggerContent}
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="switcher-sheet">
            <Dialog.Title className="sr-only">Chats</Dialog.Title>
            {content}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    )
  }

  const trigger = (
    <Popover.Trigger className={triggerClass} aria-label={triggerLabel}>
      {triggerContent}
    </Popover.Trigger>
  )

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {title !== undefined ? (
        trigger
      ) : (
        <Hint label="Chats" side="bottom" align="end">
          {trigger}
        </Hint>
      )}
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align={title !== undefined ? 'start' : 'end'}
          sideOffset={6}
          className="select-positioner"
        >
          <Popover.Popup className="switcher-popup">
            <Popover.Title className="sr-only">Chats</Popover.Title>
            {content}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
