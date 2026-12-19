import { isDirRef, refPath } from '@corvus/client/refs'
import type { ArtifactKind } from '@corvus/shared/artifacts'
import { ArrowLeft, FileText, PanelLeftOpen, X } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Hint } from '../../ui/Hint.tsx'
import { FilePanel } from './FilePanel.tsx'

type FileBrowserDialogProps = {
  /** The ref it opened on: a folder (`src:dir/`) or a file (`src:dir/a.c#L3-9`). */
  initialRef: string
  onClose: () => void
  onGenerate: (kind: ArtifactKind, ref: string) => void
  onAskRef: (ref: string) => void
  /** Moves the open file back into the sidebar, beside the source tree. */
  onDock: (ref: string) => void
}

/** The folder a file ref lives in, as a directory ref. */
function parentDirRef(ref: string): string {
  const colonIdx = ref.indexOf(':')
  if (colonIdx === -1) return `${ref}:`
  const sourceId = ref.slice(0, colonIdx)
  const path = refPath(ref)
  const slash = path.lastIndexOf('/')
  return slash === -1 ? `${sourceId}:` : `${sourceId}:${path.slice(0, slash)}/`
}

function fileName(ref: string): string {
  const path = refPath(ref)
  return path.split('/').at(-1) ?? path
}

/** A large view for browsing a source: the folder on the left, the picked file on the right. */
export function FileBrowserDialog({
  initialRef,
  onClose,
  onGenerate,
  onAskRef,
  onDock,
}: FileBrowserDialogProps) {
  const startsOnFile = !isDirRef(initialRef)
  const [dirRef, setDirRef] = useState(() => (startsOnFile ? parentDirRef(initialRef) : initialRef))
  const [fileRef, setFileRef] = useState<string | null>(startsOnFile ? initialRef : null)
  const [effectiveFileRef, setEffectiveFileRef] = useState<string | null>(
    startsOnFile ? initialRef : null,
  )
  // On a phone only one pane fits; this says which one shows.
  const [pane, setPane] = useState<'list' | 'file'>(startsOnFile ? 'file' : 'list')

  const selectRef = useCallback((ref: string) => {
    if (isDirRef(ref)) {
      setDirRef(ref)
      setPane('list')
    } else {
      setFileRef(ref)
      setEffectiveFileRef(ref)
      setDirRef((currentDir) => {
        const currentSource = currentDir.slice(0, currentDir.indexOf(':'))
        const nextSource = ref.slice(0, ref.indexOf(':'))
        return nextSource && nextSource !== currentSource ? parentDirRef(ref) : currentDir
      })
      setPane('file')
    }
  }, [])

  const sourceId = dirRef.slice(0, dirRef.indexOf(':'))

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="browse-dialog gap-0 p-0" data-pane={pane}>
        <header className="browse-dialog-head">
          {pane === 'file' && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="browse-dialog-back"
              aria-label="Back to folder"
              onClick={() => setPane('list')}
            >
              <ArrowLeft size={16} aria-hidden="true" />
            </Button>
          )}
          <DialogTitle className="browse-dialog-title">
            <span className="mono">{sourceId}</span>
          </DialogTitle>
          <div className="browse-dialog-tools">
            {fileRef !== null && (
              <Hint label="Show in sidebar" side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="browse-dialog-dock"
                  aria-label="Show in sidebar"
                  onClick={() => onDock(effectiveFileRef ?? fileRef)}
                >
                  <PanelLeftOpen size={16} aria-hidden="true" />
                </Button>
              </Hint>
            )}
            <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </div>
        </header>

        <div className="browse-dialog-body">
          <div className="browse-dialog-list">
            <FilePanel
              refString={dirRef}
              activeRef={fileRef}
              onGenerate={onGenerate}
              onAskRef={onAskRef}
              onSelectRef={selectRef}
            />
          </div>
          <div className="browse-dialog-file">
            {fileRef !== null ? (
              <FilePanel
                refString={fileRef}
                onGenerate={onGenerate}
                onAskRef={onAskRef}
                onSelectRef={selectRef}
                onEffectiveRefChange={setEffectiveFileRef}
              />
            ) : (
              <div className="browse-dialog-empty">
                <FileText size={20} aria-hidden="true" />
                <p>Pick a file to read it here.</p>
              </div>
            )}
          </div>
        </div>
        <span className="sr-only" aria-live="polite">
          {fileRef ? `Showing ${fileName(fileRef)}` : ''}
        </span>
      </DialogContent>
    </Dialog>
  )
}
