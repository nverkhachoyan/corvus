import '../sources/upload-sources-form.css'
import './upload-pdf-form.css'
import { MAX_PDF_BYTES } from '@corvus/shared/ingest'
import { BookOpen, FileUp, Trash2, X } from 'lucide-react'
import { type DragEvent, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDeleteJob, useIngestJobs, useUploadPdf } from '../../api/ingest.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { confirm } from '../../state/confirm.ts'
import { navigate } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { formatBytes } from '../sources/uploadSources.logic.ts'
import { ageLabel, statusLabel } from './pdfJob.logic.ts'

type UploadPdfFormProps = {
  onDone: () => void
  onCancel: () => void
  className?: string
  head?: ReactNode
}

function pdfRejectReason(name: string, size: number): string | null {
  if (!/\.pdf$/i.test(name)) return 'Only PDF files become books.'
  if (size > MAX_PDF_BYTES) return `Larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`
  if (size === 0) return 'The file is empty.'
  return null
}

export function UploadPdfForm({ onDone, onCancel, className, head }: UploadPdfFormProps) {
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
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
    if (!window.matchMedia('(pointer: coarse)').matches) {
      pickRef.current?.focus()
    }
  }, [])

  function onDrop(event: DragEvent<HTMLButtonElement>): void {
    event.preventDefault()
    setDragging(false)
    if (uploading) return
    const dropped = event.dataTransfer.files?.[0] ?? null
    if (dropped) {
      setFile(dropped)
      setError(null)
    }
  }

  async function handleRemoveJob(jobId: string, label: string): Promise<void> {
    const ok = await confirm({
      title: `Delete "${label}"?`,
      description: 'This stops and removes the uploaded PDF job.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (!ok) return
    remove.mutate(jobId)
  }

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
            data-dragging={dragging ? 'true' : undefined}
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <span className="upload-drop-icon" aria-hidden="true">
              <FileUp size={18} />
            </span>
            <span className="upload-drop-text">
              <span className="upload-drop-title">Choose or drop a PDF</span>
              <span className="upload-drop-help">
                It becomes a book in the Reader. You check its chapters first.
              </span>
            </span>
          </button>
        )}
        {error && <StateLine error>{error}</StateLine>}
        {remove.error && (
          <StateLine error>
            {queryErrorMessage(remove.error, "Couldn't delete that PDF job.")}
          </StateLine>
        )}

        {jobs.length > 0 && (
          <div className="pdf-waiting">
            <h3 className="pdf-waiting-title">Waiting to be added</h3>
            <ul className="pdf-waiting-list">
              {jobs.map((job) => {
                const label = job.target
                  ? `${job.target.book}, chapter ${job.target.chapter}`
                  : job.file
                return (
                  <li key={job.id} className="pdf-waiting-row">
                    <button type="button" className="pdf-waiting-open" onClick={() => open(job.id)}>
                      <span className="pdf-waiting-name">{label}</span>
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
                      onClick={() => void handleRemoveJob(job.id, label)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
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
