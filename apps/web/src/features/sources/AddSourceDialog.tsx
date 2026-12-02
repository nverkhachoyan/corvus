import './add-source-dialog.css'
import '../library/generate-dialog.css'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { AddSourcePanel } from './AddSourcePanel.tsx'

type AddSourceDialogProps = {
  open: boolean
  onAdded: (sourceIds: string[]) => void
  onClose: () => void
}

/** The rail's Add source button opens this: upload files or add a path (a sheet on a phone). */
export function AddSourceDialog({ open, onAdded, onClose }: AddSourceDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        sheet
        className="add-source-dialog max-w-none gap-0 p-0 sm:max-w-none"
      >
        <AddSourcePanel
          className="source-form--dialog"
          onAdded={onAdded}
          onCancel={onClose}
          head={
            <header className="gen-dialog-head">
              <DialogTitle className="gen-dialog-title">Add a source</DialogTitle>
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
          }
        />
      </DialogContent>
    </Dialog>
  )
}
