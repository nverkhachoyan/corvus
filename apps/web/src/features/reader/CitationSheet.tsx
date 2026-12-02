import { PanelLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { FilePanel } from '../files/FilePanel.tsx'

/**
 * A cited source opened from the Reader, like a footnote: a sheet over the page (from the
 * bottom on a phone, the side on a laptop), so the reader keeps their place in the book.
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
    <Dialog
      open={refString !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="citation-sheet max-w-none translate-x-0 translate-y-0 gap-0 p-0 sm:max-w-none"
      >
        <header className="citation-sheet-head">
          <DialogTitle className="citation-sheet-title">Cited source</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="citation-sheet-dock"
            onClick={() => {
              if (refString) openRef(refString)
              onClose()
            }}
          >
            <PanelLeft size={15} aria-hidden="true" />
            <span>Open in sidebar</span>
          </Button>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
            <X size={16} aria-hidden="true" />
          </DialogClose>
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
      </DialogContent>
    </Dialog>
  )
}
