import './pdf-job.css'
import type { IngestAgentOptions, IngestJobDto } from '@corvus/shared/ingest'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { HttpError } from '../../api/client.ts'
import {
  useAddJob,
  useCancelJob,
  useDeleteJob,
  useExtractJob,
  useIngestJob,
} from '../../api/ingest.ts'
import { useStatus } from '../../api/status.ts'
import { navigate, useNotebookId } from '../../state/route.ts'
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { AddBookForm } from './AddBookForm.tsx'
import { AgentOptions } from './AgentOptions.tsx'
import { ChapterRows } from './ChapterRows.tsx'
import {
  type ChapterRow,
  chaptersFromRows,
  jobStage,
  progressFraction,
  progressLabel,
  rowProblems,
  rowsFromChapters,
  summaryLine,
} from './pdfJob.logic.ts'

/** A book from a PDF in the making (ADR-0018): chapters, extraction, then adding the book. */
export function PdfJobView({ jobId }: { jobId: string }) {
  const query = useIngestJob(jobId)
  if (query.data) return <PdfJob key={query.data.id} job={query.data} />
  const gone = query.error instanceof HttpError && query.error.status === 404
  return (
    <section className="pdf-view" aria-label="Book from a PDF">
      <div className="pdf-inner">
        {query.error ? (
          <StateLine error={!gone} onRetry={gone ? undefined : () => void query.refetch()}>
            {gone
              ? 'This PDF isn’t waiting any more: it was added as a book or deleted.'
              : query.error.message}
          </StateLine>
        ) : (
          <StateLine>Loading…</StateLine>
        )}
      </div>
    </section>
  )
}

function PdfJob({ job }: { job: IngestJobDto }) {
  const notebookId = useNotebookId()
  const [rows, setRows] = useState<ChapterRow[]>(() => rowsFromChapters(job.chapters))
  const [edited, setEdited] = useState(false)
  const [agent, setAgent] = useState<IngestAgentOptions | null>(job.agent)
  const [showProblems, setShowProblems] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // A clean outline starts collapsed. Opening it, or a re-extract, stays open across polls.
  const [editingChapters, setEditingChapters] = useState(() => !job.outline || job.target !== null)
  const extract = useExtractJob(job.id)
  const cancel = useCancelJob(job.id)
  const add = useAddJob(job.id)
  const remove = useDeleteJob()
  const status = useStatus().data
  const providers = (status?.providers ?? []).filter((p) => p.available && p.images)

  // Until the person edits them, the rows follow the job (a start from another device).
  const saved = JSON.stringify(job.chapters)
  useEffect(() => {
    if (!edited) setRows(rowsFromChapters(JSON.parse(saved)))
  }, [saved, edited])

  const stage = jobStage(job, rows)
  const problems = useMemo(() => rowProblems(rows, job.pageCount), [rows, job.pageCount])
  const running = stage === 'extracting'
  const target = job.target

  function onRows(next: ChapterRow[]): void {
    setRows(next)
    setEdited(true)
  }

  function startExtract(): void {
    if (problems.length > 0) {
      setShowProblems(true)
      return
    }
    setShowProblems(false)
    extract.mutate(
      { chapters: chaptersFromRows(rows), agent },
      { onSuccess: () => setEdited(false) },
    )
  }

  function deleteJob(): void {
    setConfirmDelete(false)
    remove.mutate(job.id, { onSuccess: () => void navigate({ view: 'sources' }) })
  }

  const count = rows.length
  const extractLabel =
    stage !== 'review'
      ? 'Extract again'
      : !editingChapters
        ? 'Build book'
        : `Extract ${count === 1 ? 'the chapter' : `${count} chapters`}`

  return (
    <section className="pdf-view" aria-label="Book from a PDF">
      <div className="pdf-inner">
        <header className="pdf-head">
          <h1 className="pdf-title">
            {target ? `Extract chapter ${target.chapter} again` : job.file}
          </h1>
          <p className="pdf-sub">
            {target
              ? `From ${job.file}, into ${target.book}. Fixes and the agent’s edits are replayed.`
              : `${job.pageCount} pages · ${
                  job.outline
                    ? 'chapters proposed from its outline; check them'
                    : 'no outline, so one chapter for now'
                }`}
          </p>
        </header>

        <section className="pdf-section" aria-labelledby="pdf-chapters">
          <h2 id="pdf-chapters" className="pdf-section-title">
            {target ? 'Pages' : 'Chapters'}
          </h2>
          {editingChapters ? (
            <>
              <p className="pdf-help">
                Pages are the PDF’s own, counted from 1. Leave out covers and back matter.
              </p>
              <ChapterRows
                jobId={job.id}
                pageCount={job.pageCount}
                rows={rows}
                onChange={onRows}
                disabled={running || extract.isPending}
                fixed={target !== null}
              />
              {showProblems && problems.length > 0 && (
                <StateLine error>{problems.join('. ')}.</StateLine>
              )}
            </>
          ) : (
            <p className="pdf-help">
              {count} {count === 1 ? 'chapter' : 'chapters'} detected from outline
              {' · '}
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setEditingChapters(true)}
              >
                Edit chapters
              </button>
            </p>
          )}
        </section>

        <section className="pdf-section" aria-labelledby="pdf-agent">
          <h2 id="pdf-agent" className="pdf-section-title">
            Agent pass
          </h2>
          <AgentOptions
            providers={providers}
            preferred={status?.defaultModel?.choice ?? null}
            value={agent}
            onChange={setAgent}
            disabled={running || extract.isPending}
          />
        </section>

        <section className="pdf-section" aria-labelledby="pdf-extract" aria-live="polite">
          <h2 id="pdf-extract" className="pdf-section-title">
            Extraction
          </h2>
          {running ? (
            <div className="pdf-progress">
              <Progress
                className="pdf-progress-bar"
                max={100}
                value={
                  progressFraction(job.progress) !== undefined
                    ? Math.round((progressFraction(job.progress) ?? 0) * 100)
                    : null
                }
                aria-label="Extraction progress"
              />
              <p className="pdf-progress-line">
                {progressLabel(job.progress)}. You can leave this page; it keeps going.
              </p>
              <div className="pdf-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate()}
                >
                  {cancel.isPending ? 'Cancelling…' : 'Cancel'}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {stage === 'failed' && job.error && (
                <StateLine error={job.error !== 'Cancelled'}>
                  {job.error === 'Cancelled' ? 'Cancelled.' : job.error}
                </StateLine>
              )}
              {(stage === 'extracted' || stage === 'changed') && job.summary && (
                <p className="pdf-summary">
                  {stage === 'changed' ? 'Last time: ' : ''}
                  {summaryLine(job)}
                </p>
              )}
              {stage === 'extracted' && job.agentSummary && (
                <p className="pdf-summary">
                  Agent: {job.agentSummary.accepted} of {job.agentSummary.pages} pages edited,{' '}
                  {job.agentSummary.refused} refused
                  {job.agentSummary.costUsd > 0 ? ` · $${job.agentSummary.costUsd.toFixed(2)}` : ''}
                </p>
              )}
              {stage === 'extracted' && job.error && <StateLine>{job.error}</StateLine>}
              {stage === 'changed' && (
                <StateLine>The chapters changed since; extract them again to add them.</StateLine>
              )}
              {extract.error && <StateLine error>{extract.error.message}</StateLine>}
              {stage !== 'extracted' && (
                <div className="pdf-actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={extract.isPending}
                    onClick={startExtract}
                  >
                    {extract.isPending ? 'Starting…' : extractLabel}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {stage === 'extracted' && (
          <section className="pdf-section" aria-labelledby="pdf-add">
            <h2 id="pdf-add" className="pdf-section-title">
              {target ? 'Replace the chapter' : 'Add the book'}
            </h2>
            {target ? (
              <>
                <p className="pdf-help">
                  Block ids stay where the text is the same, so asides and fixes stay with them.
                </p>
                {add.error && <StateLine error>{add.error.message}</StateLine>}
                <div className="pdf-actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={add.isPending}
                    onClick={() =>
                      add.mutate(
                        { bookId: target.book, title: '', author: '' },
                        {
                          onSuccess: (r) =>
                            void navigate(
                              {
                                view: 'book',
                                bookId: r.bookId,
                                chapter: `ch${target.chapter}`,
                                section: null,
                                at: null,
                              },
                              { notebookId: r.notebookId },
                            ),
                        },
                      )
                    }
                  >
                    {add.isPending ? 'Replacing…' : `Replace chapter ${target.chapter}`}
                  </button>
                </div>
              </>
            ) : (
              <AddBookForm
                file={job.file}
                pdfTitle={job.pdfTitle}
                pdfAuthor={job.pdfAuthor}
                notebookId={notebookId}
                busy={add.isPending}
                error={add.error?.message ?? null}
                onAdd={(request) =>
                  add.mutate(request, {
                    onSuccess: (r) =>
                      void navigate(
                        { view: 'book', bookId: r.bookId, chapter: null, section: null, at: null },
                        { notebookId: r.notebookId },
                      ),
                  })
                }
              />
            )}
          </section>
        )}

        <footer className="pdf-foot">
          <button
            type="button"
            className="btn btn--ghost btn--danger-hover"
            disabled={remove.isPending}
            onClick={() => setConfirmDelete(true)}
          >
            Delete this PDF
          </button>
          {remove.error && <StateLine error>{remove.error.message}</StateLine>}
        </footer>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this PDF?"
        description={
          running
            ? 'The extraction stops, and Corvus’s copy of the PDF and its chapters go.'
            : 'Corvus’s copy of the PDF and anything extracted from it go. Books already added stay.'
        }
        confirmLabel="Delete"
        destructive
        onConfirm={deleteJob}
        onCancel={() => setConfirmDelete(false)}
      />
    </section>
  )
}
