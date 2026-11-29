import './confirm-dialog.css'
import { AlertDialog } from '@base-ui/react/alert-dialog'

type ConfirmDialogProps = {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Accessible confirmation modal backed by Base UI AlertDialog. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel()
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="dialog-backdrop" />
        <AlertDialog.Popup className="alert-dialog">
          <AlertDialog.Title className="alert-dialog-title">{title}</AlertDialog.Title>
          <AlertDialog.Description className="alert-dialog-desc">
            {description}
          </AlertDialog.Description>
          <div className="alert-dialog-actions">
            <AlertDialog.Close type="button" className="btn btn--ghost">
              Cancel
            </AlertDialog.Close>
            <button
              type="button"
              className={destructive ? 'btn btn--danger' : 'btn btn--primary'}
              onClick={() => {
                onConfirm()
              }}
            >
              {confirmLabel}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
