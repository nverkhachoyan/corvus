import './flags.css'
import type { BookFixDto, BookFlagDto } from '@corvus/shared'
import { Flag, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAskBlock, useFixBlock, useSetFlagStatus, useUndoFix } from '../../api/books.ts'
import { bookFigureUrl, bookPageUrl } from '../../api/client.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useFixStore } from '../../state/flags.ts'
import { useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  blockAbove,
  blockText,
  type DiffLine,
  flagPages,
  joinBlockTexts,
  lineDiff,
  reasonSentence,
} from './flags.logic.ts'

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
    <Dialog
      open={page !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="page-sheet gap-0 p-0">
        {page !== null && (
          <>
            <div className="fix-sheet-head">
              <DialogTitle className="fix-sheet-title">PDF page {page}</DialogTitle>
              <Button type="button" variant="ghost" size="icon-sm" onClick={onClose}>
                <X size={16} aria-hidden="true" />
                <span className="sr-only">Close</span>
              </Button>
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
      </DialogContent>
    </Dialog>
  )
}

/**
 * A quiet row under a block the PDF extractor's checks flagged. It says which page to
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
 * A quiet row under a block the reader fixed, while the extraction notes show: the fix can be
 * undone, putting back the text the extraction wrote (a join comes apart again).
 */
export function FixedRow({
  bookId,
  chapter,
  fix,
}: {
  bookId: string
  chapter: string
  fix: BookFixDto
}) {
  const undo = useUndoFix(bookId, chapter)
  return (
    <p className="fixed-row">
      <span>You fixed this block.</span>
      <Button
        type="button"
        variant="link"
        size="sm"
        disabled={undo.isPending}
        onClick={() => undo.mutate(fix.id)}
      >
        <Undo2 size={13} aria-hidden="true" />
        {undo.isPending ? 'Undoing…' : 'Undo fix'}
      </Button>
      {undo.error && (
        <StateLine className="fixed-row-error" error>
          {queryErrorMessage(undo.error, 'Could not undo the fix')}
        </StateLine>
      )}
    </p>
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
    <Dialog
      open={block !== null}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent showCloseButton={false} className="fix-sheet gap-0 p-0">
        {block !== null && (
          // Keyed by block, so each block starts from its own text.
          <FixBody
            key={block}
            bookId={bookId}
            chapter={chapter}
            block={block}
            original={fileText === undefined ? null : blockText(fileText, block)}
            above={fileText === undefined ? null : blockAbove(fileText, block)}
            flags={flags.filter((f) => f.block === block && f.status === 'open')}
            onDone={close}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function FixBody({
  bookId,
  chapter,
  block,
  original,
  above,
  flags,
  onDone,
}: {
  bookId: string
  chapter: string
  block: string
  original: string | null
  /** The block above in the section, which a paragraph the PDF broke in two can join. */
  above: { id: string; text: string } | null
  flags: readonly BookFlagDto[]
  onDone: () => void
}) {
  const notebookId = useNotebookId()
  const [draft, setDraft] = useState(original ?? '')
  const [zoom, setZoom] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [joined, setJoined] = useState(false)
  const fix = useFixBlock(bookId, chapter)
  const accept = useSetFlagStatus(bookId, chapter)
  const ask = useAskBlock(bookId)
  const providers = useStatus().data?.providers ?? []
  const seeing = providers.filter((p) => p.available && p.images)
  const pages = flagPages(flags)
  const busy = fix.isPending || accept.isPending || ask.isPending
  const error = fix.error ?? accept.error ?? ask.error
  // Joined, the fix replaces both blocks, so it's measured against both.
  const before = original !== null && joined && above ? `${above.text}\n\n${original}` : original
  const changed = before !== null && draft.trim() !== '' && (joined || draft !== before)
  const agentEdit = flags.find((f) => f.agentEdit)?.agentEdit ?? null

  async function askAgent(): Promise<void> {
    setNote(null)
    // The server takes the notebook's default when it takes images, else one that does (M19).
    const answer = await ask.mutateAsync({ block })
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

  function join(): void {
    if (!above) return
    setDraft((d) => joinBlockTexts(above.text, d))
    setJoined(true)
  }

  function unjoin(): void {
    setDraft(original ?? '')
    setJoined(false)
  }

  async function save(): Promise<void> {
    await fix.mutateAsync({ block, text: draft, joinAbove: joined || undefined })
    onDone()
  }

  return (
    <>
      <header className="fix-sheet-head">
        <DialogTitle className="fix-sheet-title">
          Page {pages.map((p) => p.page).join(', ')} of the PDF
        </DialogTitle>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={zoom ? 'Fit the page' : 'Zoom in'}
          aria-pressed={zoom}
          onClick={() => setZoom((z) => !z)}
        >
          {zoom ? (
            <ZoomOut size={16} aria-hidden="true" />
          ) : (
            <ZoomIn size={16} aria-hidden="true" />
          )}
        </Button>
        <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
          <X size={16} aria-hidden="true" />
        </DialogClose>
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
              // As many rows as the Markdown has, where the browser can't size it to content.
              rows={Math.min(24, Math.max(3, draft.split('\n').length))}
              spellCheck={false}
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
          {original !== null && above && (
            <p className="fix-join">
              <span>
                {joined
                  ? 'Joined with the block above. Saving makes them one block.'
                  : 'Did the PDF break this off the block above?'}
              </span>
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={busy}
                onClick={joined ? unjoin : join}
              >
                {joined ? 'Keep them apart' : 'Join with the block above'}
              </Button>
            </p>
          )}
          {note && <StateLine className="fix-state">{note}</StateLine>}
          {error && (
            <StateLine className="fix-state" error>
              {queryErrorMessage(error, 'Could not save')}
            </StateLine>
          )}
          {changed && before !== null && (
            <details className="fix-diff" open>
              <summary>What the fix changes</summary>
              <Diff lines={lineDiff(before, draft)} />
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
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void askAgent().catch(() => {})}
          >
            {ask.isPending ? 'Asking…' : 'Ask the agent'}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          disabled={busy || flags.length === 0}
          onClick={() => void acceptAll().catch(() => {})}
        >
          It’s right
        </Button>
        <Button
          type="button"
          disabled={busy || !changed}
          onClick={() => void save().catch(() => {})}
        >
          {fix.isPending ? 'Saving…' : 'Save fix'}
        </Button>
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
