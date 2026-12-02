import './generate-dialog.css'
import './explorer-dialog.css'
import { Dialog } from '@base-ui/react/dialog'
import type { ExplorerSummaryDto } from '@corvus/shared'
import { MessageSquare, X } from 'lucide-react'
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
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="gen-dialog explorer-dialog">
          <div className="gen-dialog-form">
            <header className="gen-dialog-head">
              <Dialog.Title className="gen-dialog-title">
                {summary?.title ?? 'Explorer'}
              </Dialog.Title>
              <Dialog.Close
                type="button"
                className="btn btn--ghost btn--icon gen-dialog-close"
                aria-label="Close"
              >
                <X size={16} aria-hidden="true" />
              </Dialog.Close>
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
                      <button
                        type="button"
                        className="btn btn--ghost explorer-dialog-unpin"
                        disabled={unpin.isPending}
                        onClick={() => unpin.mutate(pin.asideId)}
                      >
                        Unpin
                      </button>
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
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    onClose()
                    navigate({ view: 'chat', threadId: summary.threadId })
                  }}
                >
                  <MessageSquare size={14} aria-hidden="true" />
                  <span>Open the chat</span>
                </button>
              )}
              {summary && (
                <button
                  type="button"
                  className="btn btn--ghost btn--danger-hover"
                  onClick={() => onDelete(summary)}
                >
                  Delete
                </button>
              )}
            </footer>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
