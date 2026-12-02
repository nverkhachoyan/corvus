import './flags.css'
import { Dialog } from '@base-ui/react/dialog'
import type { BookFlagDto } from '@corvus/shared'
import { Flag, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useState } from 'react'
import { useFixBlock, useSetFlagStatus } from '../../api/books.ts'
import { bookFigureUrl } from '../../api/client.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useFixStore } from '../../state/flags.ts'
import { useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { blockText, flagPages, reasonSentence } from './flags.logic.ts'

/**
 * A quiet row under a block the PDF extractor's checks flagged (ADR-0016). It says which page to
 * compare with; tapping it opens the fix view.
 */
export function FlagRow({ block, flags }: { block: string; flags: readonly BookFlagDto[] }) {
  const open = useFixStore((s) => s.open)
  const pages = flagPages(flags).map((p) => p.page)
  return (
    <button type="button" className="flag-row" onClick={() => open(block)}>
      <Flag size={13} aria-hidden="true" className="flag-row-icon" />
      <span>
        Check against page{pages.length > 1 ? 's' : ''} {pages.join(', ')} of the PDF
      </span>
    </button>
  )
}

/**
 * The fix view: the PDF page beside the block's Markdown. The reader can edit the block, which
 * saves a fix the book keeps through re-extraction, or accept it as it is.
 */
export function FixSheet({
  bookId,
  chapter,
  fileText,
  flags,
}: {
  bookId: string
  chapter: string
  /** The section file's reading copy, markers included. */
  fileText: string | undefined
  flags: readonly BookFlagDto[]
}) {
  const block = useFixStore((s) => s.block)
  const close = useFixStore((s) => s.close)
  return (
    <Dialog.Root
      open={block !== null}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="fix-sheet">
          {block !== null && (
            // Keyed by block, so each block starts from its own text.
            <FixBody
              key={block}
              bookId={bookId}
              chapter={chapter}
              block={block}
              original={fileText === undefined ? null : blockText(fileText, block)}
              flags={flags.filter((f) => f.block === block && f.status === 'open')}
              onDone={close}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function FixBody({
  bookId,
  chapter,
  block,
  original,
  flags,
  onDone,
}: {
  bookId: string
  chapter: string
  block: string
  original: string | null
  flags: readonly BookFlagDto[]
  onDone: () => void
}) {
  const notebookId = useNotebookId()
  const [draft, setDraft] = useState(original ?? '')
  const [zoom, setZoom] = useState(false)
  const fix = useFixBlock(bookId, chapter)
  const accept = useSetFlagStatus(bookId, chapter)
  const pages = flagPages(flags)
  const busy = fix.isPending || accept.isPending
  const error = fix.error ?? accept.error
  const changed = original !== null && draft.trim() !== '' && draft !== original

  async function acceptAll(): Promise<void> {
    for (const f of flags) await accept.mutateAsync({ flagId: f.id, status: 'accepted' })
    onDone()
  }

  async function save(): Promise<void> {
    await fix.mutateAsync({ block, text: draft })
    onDone()
  }

  return (
    <>
      <header className="fix-sheet-head">
        <Dialog.Title className="fix-sheet-title">
          Page {pages.map((p) => p.page).join(', ')} of the PDF
        </Dialog.Title>
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          aria-label={zoom ? 'Fit the page' : 'Zoom in'}
          aria-pressed={zoom}
          onClick={() => setZoom((z) => !z)}
        >
          {zoom ? (
            <ZoomOut size={16} aria-hidden="true" />
          ) : (
            <ZoomIn size={16} aria-hidden="true" />
          )}
        </button>
        <Dialog.Close className="btn btn--ghost btn--icon" aria-label="Close">
          <X size={16} aria-hidden="true" />
        </Dialog.Close>
      </header>

      <div className="fix-sheet-body">
        <div className="fix-page" data-zoom={zoom ? 'true' : undefined}>
          {pages.map((p) =>
            p.image ? (
              <img
                key={p.page}
                src={bookFigureUrl(notebookId, bookId, p.image)}
                alt={`Page ${p.page} of the PDF`}
              />
            ) : null,
          )}
        </div>

        <div className="fix-edit">
          <ul className="fix-reasons">
            {flags.map((f) => (
              <li key={f.id}>{reasonSentence(f.reason)}</li>
            ))}
          </ul>
          {original === null ? (
            <StateLine className="fix-state">This block isn’t in the section any more.</StateLine>
          ) : (
            <textarea
              className="fix-text"
              aria-label="The block’s Markdown"
              value={draft}
              spellCheck={false}
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
          {error && (
            <StateLine className="fix-state" error>
              {queryErrorMessage(error, 'Could not save')}
            </StateLine>
          )}
        </div>
      </div>

      <footer className="fix-sheet-actions">
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy || flags.length === 0}
          onClick={() => void acceptAll().catch(() => {})}
        >
          It’s right
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || !changed}
          onClick={() => void save().catch(() => {})}
        >
          {fix.isPending ? 'Saving…' : 'Save fix'}
        </button>
      </footer>
    </>
  )
}
