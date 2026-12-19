import './thread-switcher.css'
import { cn } from 'cn'
import { ChevronDown, MessagesSquare, SquarePen, X } from 'lucide-react'
import { useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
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
  const { renameThread, deleteThread, actionError, clearActionError } = useThreadActions()

  const threads = threadsQuery.data ?? []
  const error = threadsQuery.error
    ? queryErrorMessage(threadsQuery.error, "Couldn't load chats.")
    : null
  const elsewhereRunning = threads.some((t) => t.running && t.id !== activeThreadId)

  function go(threadId: string | null): void {
    setOpen(false)
    void navigate({ view: 'chat', threadId })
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
    title !== undefined
      ? 'switcher-trigger'
      : cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'switcher-icon-trigger')
  const triggerLabel = `${title !== undefined ? `${title}, switch chat` : 'Switch chat'}${
    elsewhereRunning ? ' (a chat is answering)' : ''
  }`

  const content = (
    <>
      <div className="switcher-head">
        <span className="switcher-heading">Chats</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="switcher-new"
          onClick={() => go(null)}
        >
          <SquarePen size={14} aria-hidden="true" />
          New chat
        </Button>
        {sheet && (
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
            <X size={16} aria-hidden="true" />
          </DialogClose>
        )}
      </div>
      <nav className="switcher-list" aria-label="Chats">
        <ThreadList
          threads={threads}
          activeThreadId={activeThreadId}
          loading={threadsQuery.isPending}
          error={error}
          actionError={actionError}
          onRetry={() => {
            clearActionError()
            void threadsQuery.refetch()
          }}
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
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          className={triggerClass}
          aria-label={triggerLabel}
          data-has-title={title !== undefined ? 'true' : undefined}
        >
          {triggerContent}
        </DialogTrigger>
        <DialogContent
          showCloseButton={false}
          className="switcher-sheet translate-x-0 translate-y-0 gap-0 p-0"
        >
          <DialogTitle className="sr-only">Chats</DialogTitle>
          {content}
        </DialogContent>
      </Dialog>
    )
  }

  const trigger = (
    <PopoverTrigger className={triggerClass} aria-label={triggerLabel}>
      {triggerContent}
    </PopoverTrigger>
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {title !== undefined ? (
        trigger
      ) : (
        <Hint label="Chats" side="bottom" align="end">
          {trigger}
        </Hint>
      )}
      <PopoverContent
        side="bottom"
        align={title !== undefined ? 'start' : 'end'}
        sideOffset={6}
        className="switcher-popup gap-0 p-0"
      >
        <PopoverTitle className="sr-only">Chats</PopoverTitle>
        {content}
      </PopoverContent>
    </Popover>
  )
}
