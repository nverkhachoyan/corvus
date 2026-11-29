import { Dialog } from '@base-ui/react/dialog'
import type { ArtifactKind } from '@corvus/shared'
import { ArrowLeft, FileText, PanelRightOpen, X } from 'lucide-react'
import { useCallback, useState } from 'react'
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

export function isDirRef(ref: string): boolean {
  const colonIdx = ref.indexOf(':')
  if (colonIdx === -1) return true
  const rest = ref.slice(colonIdx + 1).split('#')[0] ?? ''
  return rest.length === 0 || rest.endsWith('/')
}

/** The folder a file ref lives in, as a directory ref. */
function parentDirRef(ref: string): string {
  const colonIdx = ref.indexOf(':')
  if (colonIdx === -1) return `${ref}:`
  const sourceId = ref.slice(0, colonIdx)
  const path = ref.slice(colonIdx + 1).split('#')[0] ?? ''
  const slash = path.lastIndexOf('/')
  return slash === -1 ? `${sourceId}:` : `${sourceId}:${path.slice(0, slash)}/`
}

function fileName(ref: string): string {
  const path = ref.slice(ref.indexOf(':') + 1).split('#')[0] ?? ''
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
  // On a phone only one pane fits; this says which one shows.
  const [pane, setPane] = useState<'list' | 'file'>(startsOnFile ? 'file' : 'list')

  const selectRef = useCallback((ref: string) => {
    if (isDirRef(ref)) {
      setDirRef(ref)
      setPane('list')
    } else {
      setFileRef(ref)
      setPane('file')
    }
  }, [])

  const sourceId = dirRef.slice(0, dirRef.indexOf(':'))

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="browse-dialog" data-pane={pane}>
          <header className="browse-dialog-head">
            {pane === 'file' && (
              <button
                type="button"
                className="btn btn--ghost btn--icon browse-dialog-back"
                aria-label="Back to folder"
                onClick={() => setPane('list')}
              >
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
            )}
            <Dialog.Title className="browse-dialog-title">
              <span className="mono">{sourceId}</span>
            </Dialog.Title>
            <div className="browse-dialog-tools">
              {fileRef !== null && (
                <Hint label="Show in sidebar" side="bottom">
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon browse-dialog-dock"
                    aria-label="Show in sidebar"
                    onClick={() => onDock(fileRef)}
                  >
                    <PanelRightOpen size={16} aria-hidden="true" />
                  </button>
                </Hint>
              )}
              <Dialog.Close className="btn btn--ghost btn--icon" aria-label="Close">
                <X size={16} aria-hidden="true" />
              </Dialog.Close>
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
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
