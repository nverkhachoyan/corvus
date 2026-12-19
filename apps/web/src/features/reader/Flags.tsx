import './flags.css'
import type { BookFixDto, BookFlagDto } from '@corvus/shared/books'
import { Flag, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { lazy, type RefObject, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  bookFigureUrl,
  bookPageUrl,
  bookPdfUrl,
  useAskBlock,
  useFixBlock,
  useSetFlagStatus,
  useUndoFix,
} from '../../api/books.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { confirm } from '../../state/confirm.ts'
import { useFixStore } from '../../state/flags.ts'
import { useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { LineDiff } from '../diff/LineDiff.tsx'
import { lineDiff } from '../diff/lineDiff.logic.ts'
import { blockAbove, blockText, flagPages, joinBlockTexts, reasonSentence } from './flags.logic.ts'
import { MIN_ZOOM, ZOOM_PRESET } from './pdfView.logic.ts'

// Loaded in its own chunk (with pdfjs-dist and its worker) only when the user opens the PDF tab.
const PdfPagesView = lazy(() => import('./PdfPagesView.tsx'))

type PageViewMode = 'image' | 'pdf'

function PageViewToggle({
  mode,
  onChange,
}: {
  mode: PageViewMode
  onChange: (mode: PageViewMode) => void
}) {
  return (
    <ToggleGroup
      className="page-view-toggle"
      variant="outline"
      size="sm"
      spacing={0}
      aria-label="Page view"
      value={[mode]}
      onValueChange={(next) => {
        const picked = next[0]
        if ((picked === 'image' || picked === 'pdf') && picked !== mode) onChange(picked)
      }}
    >
      <ToggleGroupItem value="image">Image</ToggleGroupItem>
      <ToggleGroupItem value="pdf">PDF</ToggleGroupItem>
    </ToggleGroup>
  )
}

export function PageSheet({
  bookId,
  page,
  fromPdf = true,
  onClose,
}: {
  bookId: string
  page: number | null
  fromPdf?: boolean
  onClose: () => void
}) {
  return (
    <Dialog
      open={page !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="page-sheet gap-0 p-0">
        {page !== null && (
          <PageSheetBody
            key={`${bookId}:${page}`}
            bookId={bookId}
            page={page}
            fromPdf={fromPdf}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PageSheetBody({
  bookId,
  page,
  fromPdf,
  onClose,
}: {
  bookId: string
  page: number
  fromPdf: boolean
  onClose: () => void
}) {
  const notebookId = useNotebookId()
  const [currentPage, setCurrentPage] = useState(page)
  const [mode, setMode] = useState<PageViewMode>('image')
  const [pdfZoom, setPdfZoom] = useState(MIN_ZOOM)
  const [imgError, setImgError] = useState(false)
  const [imgAttempt, setImgAttempt] = useState(0)
  const zoomed = pdfZoom > MIN_ZOOM

  function stepPage(delta: number): void {
    setCurrentPage((p) => Math.max(1, p + delta))
    setImgError(false)
  }

  return (
    <>
      <div className="fix-sheet-head">
        <DialogTitle className="fix-sheet-title">PDF page {currentPage}</DialogTitle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={currentPage <= 1}
          aria-label="Previous PDF page"
          onClick={() => stepPage(-1)}
        >
          Prev
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Next PDF page"
          onClick={() => stepPage(1)}
        >
          Next
        </Button>
        {fromPdf && <PageViewToggle mode={mode} onChange={setMode} />}
        {mode === 'pdf' && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={zoomed ? 'Fit the page' : 'Zoom in'}
            aria-pressed={zoomed}
            onClick={() => setPdfZoom((z) => (z > MIN_ZOOM ? MIN_ZOOM : ZOOM_PRESET))}
          >
            {zoomed ? (
              <ZoomOut size={16} aria-hidden="true" />
            ) : (
              <ZoomIn size={16} aria-hidden="true" />
            )}
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon-sm" onClick={onClose}>
          <X size={16} aria-hidden="true" />
          <span className="sr-only">Close</span>
        </Button>
      </div>
      {mode === 'pdf' ? (
        <Suspense
          fallback={
            <div className="page-sheet-body">
              <StateLine className="pdf-page-status">Loading PDF viewer…</StateLine>
            </div>
          }
        >
          <PdfPagesView
            url={bookPdfUrl(notebookId, bookId)}
            pages={[currentPage]}
            zoom={pdfZoom}
            onZoomChange={setPdfZoom}
            maxBaseWidth={720}
          />
        </Suspense>
      ) : (
        <div className="page-sheet-body">
          {imgError && (
            <StateLine
              className="pdf-page-status"
              error
              onRetry={() => {
                setImgError(false)
                setImgAttempt((n) => n + 1)
              }}
            >
              Couldn’t load PDF page {currentPage}.
            </StateLine>
          )}
          <img
            key={`${currentPage}-${imgAttempt}`}
            className="page-sheet-img"
            src={bookPageUrl(notebookId, bookId, currentPage)}
            alt={`PDF page ${currentPage}`}
            onLoad={() => setImgError(false)}
            onError={() => setImgError(true)}
          />
        </div>
      )}
    </>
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

export function FixSheet({
  bookId,
  chapter,
  fileText,
  flags,
  fromPdf = false,
}: {
  bookId: string
  chapter: string
  fileText: string | undefined
  flags: readonly BookFlagDto[]
  fromPdf?: boolean
}) {
  const block = useFixStore((s) => s.block)
  const close = useFixStore((s) => s.close)
  const changedRef = useRef(false)
  const askingRef = useRef(false)

  // Escape, a press outside or the close button would otherwise drop a typed fix.
  async function closeUnlessKept(): Promise<void> {
    if (askingRef.current) return
    if (changedRef.current) {
      askingRef.current = true
      const discard = await confirm({
        title: 'Discard your fix?',
        description: 'The changes you typed to this block aren’t saved.',
        confirmLabel: 'Discard',
        destructive: true,
      }).finally(() => {
        askingRef.current = false
      })
      if (!discard) return
    }
    changedRef.current = false
    close()
  }

  return (
    <Dialog
      open={block !== null}
      onOpenChange={(open) => {
        if (!open) void closeUnlessKept()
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
            fromPdf={fromPdf}
            changedRef={changedRef}
            onDone={() => {
              changedRef.current = false
              close()
            }}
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
  fromPdf,
  changedRef,
  onDone,
}: {
  bookId: string
  chapter: string
  block: string
  original: string | null
  above: { id: string; text: string } | null
  flags: readonly BookFlagDto[]
  fromPdf: boolean
  changedRef: RefObject<boolean>
  onDone: () => void
}) {
  const notebookId = useNotebookId()
  const [draft, setDraft] = useState(original ?? '')
  const [viewMode, setViewMode] = useState<PageViewMode>('image')
  const [zoom, setZoom] = useState(false)
  const [pdfZoom, setPdfZoom] = useState(MIN_ZOOM)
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
  const isZoomed = viewMode === 'pdf' ? pdfZoom > MIN_ZOOM : zoom

  useEffect(() => {
    changedRef.current = changed
  }, [changed, changedRef])

  async function askAgent(): Promise<void> {
    setNote(null)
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
        {fromPdf && pages.length > 0 && <PageViewToggle mode={viewMode} onChange={setViewMode} />}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={isZoomed ? 'Fit the page' : 'Zoom in'}
          aria-pressed={isZoomed}
          onClick={() => {
            if (viewMode === 'pdf') {
              setPdfZoom((z) => (z > MIN_ZOOM ? MIN_ZOOM : ZOOM_PRESET))
            } else {
              setZoom((z) => !z)
            }
          }}
        >
          {isZoomed ? (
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
        {viewMode === 'pdf' ? (
          <Suspense
            fallback={
              <div className="fix-page">
                <StateLine className="pdf-page-status">Loading PDF viewer…</StateLine>
              </div>
            }
          >
            <PdfPagesView
              className="fix-page-pdf"
              url={bookPdfUrl(notebookId, bookId)}
              pages={pages.map((p) => p.page)}
              zoom={pdfZoom}
              onZoomChange={setPdfZoom}
            />
          </Suspense>
        ) : (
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
        )}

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
              <LineDiff lines={lineDiff(before, draft)} />
            </details>
          )}
          {agentEdit && (
            <details className="fix-diff">
              <summary>What the agent changed on this page</summary>
              <LineDiff lines={lineDiff(agentEdit.oldText, agentEdit.newText)} />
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
