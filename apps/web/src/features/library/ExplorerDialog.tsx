import './generate-dialog.css'
import './explorer-dialog.css'
import type { ExplorerSummaryDto } from '@corvus/shared'
import { MessageSquare, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useDeleteAside } from '../../api/books.ts'
import { useExplorers } from '../../api/explorers.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useAsidesStore } from '../../state/asides.ts'
import { navigate } from '../../state/route.ts'
import { SavedExplorer } from '../explorer/ExplorerFrame.tsx'
import { useOpenRef } from '../reader/useOpenRef.ts'

/**
 * A saved explorer opened from the Library: the explorer itself, live, with Pin to book, each
 * place it is pinned (open or unpin), its chat, and Delete.
 */
export function ExplorerDialog({
  explorerId,
  onDelete,
  onClose,
}: {
  explorerId: string
  onDelete: (explorer: ExplorerSummaryDto) => void
  onClose: () => void
}) {
  const sourceIds = (useStatus().data?.sources ?? []).map((s) => s.id)
  const summary = useExplorers().data?.find((e) => e.id === explorerId)
  const unpin = useDeleteAside()
  const openRef = useOpenRef()
  const showAside = useAsidesStore((s) => s.show)

  const goTo = (ref: string) => {
    onClose()
    openRef(ref)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gen-dialog explorer-dialog max-w-none gap-0 p-0 sm:max-w-none"
      >
        <div className="gen-dialog-form">
          <header className="gen-dialog-head">
            <DialogTitle className="gen-dialog-title">{summary?.title ?? 'Explorer'}</DialogTitle>
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="gen-dialog-close"
                  aria-label="Close"
                />
              }
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </header>

          <div className="gen-dialog-body explorer-dialog-body">
            <SavedExplorer
              explorerId={explorerId}
              pinnable
              sourceIds={sourceIds}
              onSelectRef={goTo}
            />
            {summary && summary.pins.length > 0 && (
              <ul className="explorer-dialog-pins" aria-label="Pinned in">
                {summary.pins.map((pin) => (
                  <li key={pin.asideId}>
                    <button
                      type="button"
                      className="explorer-dialog-link"
                      onClick={() => {
                        showAside(pin.asideId)
                        goTo(`${pin.bookId}:${pin.file}#${pin.block}`)
                      }}
                    >
                      {pin.bookId} · {pin.file}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="explorer-dialog-unpin"
                      disabled={unpin.isPending}
                      onClick={() => unpin.mutate(pin.asideId)}
                    >
                      Unpin
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {unpin.error && (
              <p className="explorer-dialog-error" role="alert">
                {queryErrorMessage(unpin.error, 'Couldn’t unpin it')}
              </p>
            )}
          </div>

          <footer className="gen-dialog-foot explorer-dialog-foot">
            {summary?.threadId && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  onClose()
                  navigate({ view: 'chat', threadId: summary.threadId })
                }}
              >
                <MessageSquare size={14} aria-hidden="true" />
                <span>Open the chat</span>
              </Button>
            )}
            {summary && (
              <Button
                type="button"
                variant="ghost"
                className="hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onDelete(summary)}
              >
                Delete
              </Button>
            )}
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  )
}
