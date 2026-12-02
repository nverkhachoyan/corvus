import './flags.css'
import { Dialog } from '@base-ui/react/dialog'
import type { BookFlagDto } from '@corvus/shared'
import { Flag, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useState } from 'react'
import { useAskBlock, useFixBlock, useSetFlagStatus } from '../../api/books.ts'
import { bookFigureUrl, bookPageUrl } from '../../api/client.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { readModelPrefs } from '../../lib/prefs.ts'
import { useFixStore } from '../../state/flags.ts'
import { useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { blockText, type DiffLine, flagPages, lineDiff, reasonSentence } from './flags.logic.ts'

/**
 * A quiet row under a block the PDF extractor's checks flagged (ADR-0016). It says which page to
 * compare with; tapping it opens the fix view.
 */
/** A quiet control under a block that opens the original PDF page. */
export function PagePeek({ page, onOpen }: { page: number; onOpen: (page: number) => void }) {
  return (
    <button type="button" className="page-peek" onClick={() => onOpen(page)}>
      View PDF page
    </button>
  )
}

/** The original PDF page, rendered when the reader asks for it. */
export function PageSheet({
  bookId,
  page,
  onClose,
}: {
  bookId: string
  page: number | null
  onClose: () => void
}) {
  const notebookId = useNotebookId()
  return (
    <Dialog.Root
      open={page !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="page-sheet">
          {page !== null && (
            <>
              <div className="fix-sheet-head">
                <Dialog.Title className="fix-sheet-title">PDF page {page}</Dialog.Title>
                <button type="button" className="btn btn--ghost btn--icon" onClick={onClose}>
                  <X size={16} aria-hidden="true" />
                  <span className="sr-only">Close</span>
                </button>
              </div>
              <div className="page-sheet-body">
                <img
                  className="page-sheet-img"
                  src={bookPageUrl(notebookId, bookId, page)}
                  alt={`PDF page ${page}`}
                />
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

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
 * The fix view: the PDF page beside the block's Markdown, and the agent pass's edit of the page
 * if it made one. The reader can edit the block or ask the agent to redo it, then save the fix
 * the book keeps through re-extraction, or accept the block as it is.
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
  const [note, setNote] = useState<string | null>(null)
  const fix = useFixBlock(bookId, chapter)
  const accept = useSetFlagStatus(bookId, chapter)
  const ask = useAskBlock(bookId)
  const providers = useStatus().data?.providers ?? []
  const seeing = providers.filter((p) => p.available && p.images)
  const pages = flagPages(flags)
  const busy = fix.isPending || accept.isPending || ask.isPending
  const error = fix.error ?? accept.error ?? ask.error
  const changed = original !== null && draft.trim() !== '' && draft !== original
  const agentEdit = flags.find((f) => f.agentEdit)?.agentEdit ?? null

  async function askAgent(): Promise<void> {
    setNote(null)
    // The provider picked for chat, when it takes images; otherwise the server picks one.
    const prefs = readModelPrefs()
    const preferred = seeing.find((p) => p.id === prefs.provider)
    const answer = await ask.mutateAsync({
      block,
      provider: preferred?.id,
      model: preferred ? prefs.model : undefined,
    })
    if (!answer.ok) {
      setNote(
        `The agent’s version changed the wording, so it isn’t used: ${answer.reasons.join('; ')}.`,
      )
    } else if (!answer.changed) {
      setNote('The agent left the block as it is.')
    } else {
      setDraft(answer.text)
      setNote('The agent’s version is in the editor. Check it against the page, then save it.')
    }
  }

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
          {note && <StateLine className="fix-state">{note}</StateLine>}
          {error && (
            <StateLine className="fix-state" error>
              {queryErrorMessage(error, 'Could not save')}
            </StateLine>
          )}
          {changed && original !== null && (
            <details className="fix-diff" open>
              <summary>What the fix changes</summary>
              <Diff lines={lineDiff(original, draft)} />
            </details>
          )}
          {agentEdit && (
            <details className="fix-diff">
              <summary>What the agent changed on this page</summary>
              <Diff lines={lineDiff(agentEdit.oldText, agentEdit.newText)} />
            </details>
          )}
        </div>
      </div>

      <footer className="fix-sheet-actions">
        {seeing.length > 0 && original !== null && (
          <button
            type="button"
            className="btn btn--ghost"
            disabled={busy}
            onClick={() => void askAgent().catch(() => {})}
          >
            {ask.isPending ? 'Asking…' : 'Ask the agent'}
          </button>
        )}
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

/** Lines removed and added, with a little context; a sign in the gutter for each. */
function Diff({ lines }: { lines: readonly DiffLine[] }) {
  if (lines.length === 0) return <p className="fix-diff-none">No change.</p>
  return (
    <pre className="fix-diff-lines">
      {lines.map((l, k) => (
        // Lines repeat, so their place is their key.
        // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines have no other identity
        <span key={k} className="fix-diff-line" data-kind={l.kind}>
          <span className="fix-diff-sign" aria-hidden="true">
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
          </span>
          {l.text || ' '}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}
