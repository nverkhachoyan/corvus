import { Dialog } from '@base-ui/react/dialog'
import { PanelLeft, X } from 'lucide-react'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { FilePanel } from '../files/FilePanel.tsx'

/**
 * A cited source opened from the Reader, like a footnote: a sheet over the page (from the
 * bottom on a phone, the side on a laptop), so the reader keeps their place in the guide.
 */
export function CitationSheet({
  refString,
  onChangeRef,
  onClose,
}: {
  refString: string | null
  onChangeRef: (ref: string) => void
  onClose: () => void
}) {
  const openRef = useLayoutStore((s) => s.openRef)
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)

  return (
    <Dialog.Root
      open={refString !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="citation-sheet">
          <header className="citation-sheet-head">
            <Dialog.Title className="citation-sheet-title">Cited source</Dialog.Title>
            <button
              type="button"
              className="btn btn--ghost citation-sheet-dock"
              onClick={() => {
                if (refString) openRef(refString)
                onClose()
              }}
            >
              <PanelLeft size={15} aria-hidden="true" />
              <span>Open in sidebar</span>
            </button>
            <Dialog.Close className="btn btn--ghost btn--icon" aria-label="Close">
              <X size={16} aria-hidden="true" />
            </Dialog.Close>
          </header>
          {refString !== null && (
            <FilePanel
              refString={refString}
              onGenerate={(kind, ref) => {
                onClose()
                openGenerate(kind, ref)
              }}
              onAskRef={(ref) => {
                onClose()
                sendToChat(`Explain \`${ref}\`: `, { send: false })
              }}
              onSelectRef={(ref) => {
                if (isDirRef(ref)) openFileBrowser(ref)
                else onChangeRef(ref)
              }}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
