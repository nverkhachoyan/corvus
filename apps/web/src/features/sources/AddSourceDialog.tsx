import './add-source-dialog.css'
import '../library/generate-dialog.css'
import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import { AddSourceForm } from './AddSourceForm.tsx'

type AddSourceDialogProps = {
  open: boolean
  onAdded: (sourceId: string) => void
  onClose: () => void
}

/** The rail's Add source button opens this: the Sources page form in a dialog (a sheet on a phone). */
export function AddSourceDialog({ open, onAdded, onClose }: AddSourceDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="add-source-dialog">
          <AddSourceForm
            className="source-form--dialog"
            onAdded={onAdded}
            onCancel={onClose}
            head={
              <header className="gen-dialog-head">
                <Dialog.Title className="gen-dialog-title">Add a source</Dialog.Title>
                <Dialog.Close
                  type="button"
                  className="btn btn--ghost btn--icon gen-dialog-close"
                  aria-label="Close"
                >
                  <X size={16} aria-hidden="true" />
                </Dialog.Close>
              </header>
            }
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
