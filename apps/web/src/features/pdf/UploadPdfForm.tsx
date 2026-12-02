import '../sources/upload-sources-form.css'
import './upload-pdf-form.css'
import { MAX_PDF_BYTES } from '@corvus/shared/ingest'
import { BookOpen, FileUp, Trash2, X } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDeleteJob, useIngestJobs, useUploadPdf } from '../../api/ingest.ts'
import { navigate } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { formatBytes } from '../sources/uploadSources.logic.ts'
import { ageLabel, statusLabel } from './pdfJob.logic.ts'

type UploadPdfFormProps = {
  /** Closes the dialog or panel this sits in, when the job page opens. */
  onDone: () => void
  onCancel: () => void
  className?: string
  head?: ReactNode
}

/** Why a picked file can't be uploaded as a PDF, or null. */
export function pdfRejectReason(name: string, size: number): string | null {
  if (!/\.pdf$/i.test(name)) return 'Only PDF files become books.'
  if (size > MAX_PDF_BYTES) return `Larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`
  if (size === 0) return 'The file is empty.'
  return null
}

/**
 * Book from a PDF (ADR-0018): upload a PDF, then review its chapters on the job's own page.
 * Below, the PDFs still waiting to be added, to open again or delete.
 */
export function UploadPdfForm({ onDone, onCancel, className, head }: UploadPdfFormProps) {
  const [file, setFile] = useState<File | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const pickRef = useRef<HTMLButtonElement | null>(null)
  const upload = useUploadPdf()
  const jobs = useIngestJobs().data ?? []
  const remove = useDeleteJob()
  const rejected = file ? pdfRejectReason(file.name, file.size) : null
  const uploading = upload.isPending

  useEffect(() => {
    pickRef.current?.focus()
  }, [])

  function open(jobId: string): void {
    onDone()
    void navigate({ view: 'pdf', jobId })
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!file) {
      setError('Choose a PDF first.')
      return
    }
    if (rejected) return
    setError(null)
    setSent(0)
    upload.mutate(
      { file, name: file.name, onProgress: (n) => setSent(n) },
      {
        onSuccess: (job) => open(job.id),
        onError: (err) => setError(err.message),
        onSettled: () => setSent(null),
      },
    )
  }

  const now = new Date()
  return (
    <form
      className={className ? `source-form ${className}` : 'source-form'}
      onSubmit={submit}
      noValidate
    >
      {head}
      <div className="source-form-body">
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null)
            setError(null)
            event.target.value = ''
          }}
        />
        {file ? (
          <div className="pdf-file" aria-busy={uploading || undefined}>
            <BookOpen size={15} aria-hidden="true" className="upload-row-icon" />
            <span className="upload-row-name" title={file.name}>
              {file.name}
            </span>
            <span className="upload-row-meta tabular">
              {sent !== null
                ? `${Math.round((100 * sent) / Math.max(1, file.size))}%`
                : formatBytes(file.size)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="upload-row-remove"
              aria-label={`Remove ${file.name}`}
              disabled={uploading}
              onClick={() => setFile(null)}
            >
              <X size={14} aria-hidden="true" />
            </Button>
            {sent !== null && (
              <progress
                className="pdf-file-progress"
                max={Math.max(1, file.size)}
                value={sent}
                aria-label="Upload progress"
              />
            )}
            {rejected && <span className="upload-row-problem">{rejected}</span>}
          </div>
        ) : (
          <button
            ref={pickRef}
            type="button"
            className="upload-drop"
            onClick={() => inputRef.current?.click()}
          >
            <span className="upload-drop-icon" aria-hidden="true">
              <FileUp size={18} />
            </span>
            <span className="upload-drop-text">
              <span className="upload-drop-title">Choose a PDF</span>
              <span className="upload-drop-help">
                It becomes a book in the Reader. You check its chapters first.
              </span>
            </span>
          </button>
        )}
        {error && <StateLine error>{error}</StateLine>}

        {jobs.length > 0 && (
          <div className="pdf-waiting">
            <h3 className="pdf-waiting-title">Waiting to be added</h3>
            <ul className="pdf-waiting-list">
              {jobs.map((job) => (
                <li key={job.id} className="pdf-waiting-row">
                  <button type="button" className="pdf-waiting-open" onClick={() => open(job.id)}>
                    <span className="pdf-waiting-name">
                      {job.target ? `${job.target.book}, chapter ${job.target.chapter}` : job.file}
                    </span>
                    <span className="pdf-waiting-meta">
                      {statusLabel(job)} · {ageLabel(job.updatedAt, now)}
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost-destructive"
                    size="icon-sm"
                    aria-label={`Delete ${job.file}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(job.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            <p className="pdf-waiting-help">Corvus deletes these after a week untouched.</p>
          </div>
        )}
      </div>

      <div className="source-form-actions">
        <Button type="button" variant="ghost" disabled={uploading} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={uploading || !file || rejected !== null}>
          {uploading ? 'Uploading…' : 'Upload'}
        </Button>
      </div>
    </form>
  )
}
