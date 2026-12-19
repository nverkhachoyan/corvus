import './upload-sources-form.css'
import { FileText, FileUp, X } from 'lucide-react'
import { type DragEvent, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useUploadSource } from '../../api/sources.ts'
import { useStatus } from '../../api/status.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  formatBytes,
  type PickedFile,
  rejectReason,
  resolveIds,
  UPLOAD_ACCEPT,
} from './uploadSources.logic.ts'

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/

type UploadSourcesFormProps = {
  onAdded: (sourceIds: string[]) => void
  onCancel: () => void
  className?: string
  /** Rendered first inside the form, such as a dialog's title bar. */
  head?: ReactNode
}

let nextKey = 0

/** Pick or drop Markdown files; each becomes its own source, a copy Corvus keeps. */
export function UploadSourcesForm({ onAdded, onCancel, className, head }: UploadSourcesFormProps) {
  const [picked, setPicked] = useState<PickedFile[]>([])
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const dropRef = useRef<HTMLButtonElement | null>(null)

  const statusQuery = useStatus()
  const uploadMutation = useUploadSource()
  const taken = (statusQuery.data?.sources ?? []).map((s) => s.id)
  const accepted = picked.filter((p) => p.rejected === null)
  const ids = resolveIds(accepted, taken)
  const idFor = new Map(accepted.map((p, i) => [p.key, ids[i] ?? '']))

  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) {
      dropRef.current?.focus()
    }
  }, [])

  function addFiles(list: FileList | null): void {
    if (!list || list.length === 0) return
    setFormError(null)
    const next = [...list].map(
      (file): PickedFile => ({
        key: `upload-${nextKey++}`,
        file,
        idDraft: null,
        rejected: rejectReason(file.name, file.size),
        status: 'ready',
        error: null,
      }),
    )
    setPicked((current) => [...current, ...next])
  }

  function update(key: string, patch: Partial<PickedFile>): void {
    setPicked((current) => current.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  }

  function onDrop(event: DragEvent<HTMLButtonElement>): void {
    event.preventDefault()
    setDragging(false)
    if (!submitting) addFiles(event.dataTransfer.files)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFormError(null)
    if (accepted.length === 0) {
      setFormError(
        picked.length === 0 ? 'Choose a Markdown file first.' : 'None of these can be uploaded.',
      )
      return
    }
    const invalid = accepted.find((p) => !ID_PATTERN.test(idFor.get(p.key) ?? ''))
    if (invalid) {
      update(invalid.key, {
        status: 'error',
        error: 'ID: lowercase letters, digits and hyphens, starting with a letter or digit.',
      })
      return
    }

    // Freeze each id first: once one is added, the suggestions for the rest would shift.
    const jobs = accepted.map((p) => ({ key: p.key, file: p.file, id: idFor.get(p.key) ?? '' }))
    setPicked((current) =>
      current.map((p) => {
        const job = jobs.find((j) => j.key === p.key)
        return job ? { ...p, idDraft: job.id, status: 'ready', error: null } : p
      }),
    )

    setSubmitting(true)
    const added: string[] = []
    let failed = false
    for (const job of jobs) {
      update(job.key, { status: 'uploading' })
      try {
        const text = await job.file.text()
        const created = await uploadMutation.mutateAsync({
          id: job.id,
          name: job.file.name,
          text,
        })
        added.push(created.id)
        setPicked((current) => current.filter((p) => p.key !== job.key))
      } catch (err: unknown) {
        failed = true
        update(job.key, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Upload failed',
        })
      }
    }
    setSubmitting(false)
    if (!failed) onAdded(added)
  }

  const count = accepted.length
  const submitLabel = submitting
    ? 'Adding…'
    : count > 1
      ? `Add ${count} files`
      : count === 1
        ? 'Add file'
        : 'Add files'

  return (
    <form
      className={className ? `source-form ${className}` : 'source-form'}
      onSubmit={handleSubmit}
      noValidate
    >
      {head}
      <div className="source-form-body">
        {formError && <StateLine error>{formError}</StateLine>}

        <input
          ref={inputRef}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            addFiles(event.target.files)
            event.target.value = ''
          }}
        />
        <button
          ref={dropRef}
          type="button"
          className="upload-drop"
          data-dragging={dragging ? 'true' : undefined}
          data-compact={picked.length > 0 ? 'true' : undefined}
          disabled={submitting}
          onClick={() => inputRef.current?.click()}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onDragLeave={(event) => {
            const to = event.relatedTarget
            if (!(to instanceof Node && event.currentTarget.contains(to))) {
              setDragging(false)
            }
          }}
          onDrop={onDrop}
        >
          <span className="upload-drop-icon" aria-hidden="true">
            <FileUp size={18} />
          </span>
          <span className="upload-drop-text">
            <span className="upload-drop-title">
              {picked.length > 0 ? 'Add more files' : 'Choose Markdown files'}
              <span className="upload-drop-or"> or drop them here</span>
            </span>
            <span className="upload-drop-help">
              .md, .markdown or .mdx, up to 512 KB each. Corvus keeps its own copy.
            </span>
          </span>
        </button>

        {picked.length > 0 && (
          <ul className="upload-list" aria-label="Files to add">
            {picked.map((p) => (
              <UploadRow
                key={p.key}
                picked={p}
                id={idFor.get(p.key) ?? ''}
                disabled={submitting}
                onIdChange={(value) =>
                  update(p.key, {
                    idDraft: value,
                    ...(p.status === 'error' ? { status: 'ready', error: null } : {}),
                  })
                }
                onRemove={() => setPicked((current) => current.filter((x) => x.key !== p.key))}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="source-form-actions">
        <Button type="button" variant="ghost" disabled={submitting} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting || count === 0}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function UploadRow({
  picked,
  id,
  disabled,
  onIdChange,
  onRemove,
}: {
  picked: PickedFile
  id: string
  disabled: boolean
  onIdChange: (value: string) => void
  onRemove: () => void
}) {
  const { file, rejected, status, error } = picked
  const name = file.name
  const problem = rejected ?? error
  const inputId = `${picked.key}-id`
  return (
    <li
      className="upload-row"
      data-status={rejected ? 'rejected' : status}
      aria-busy={status === 'uploading' || undefined}
    >
      <FileText size={15} aria-hidden="true" className="upload-row-icon" />
      <span className="upload-row-name" title={name}>
        {name}
      </span>
      <span className="upload-row-meta tabular">
        {status === 'uploading' ? 'Adding…' : formatBytes(file.size)}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="upload-row-remove"
        aria-label={`Remove ${name}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <X size={14} aria-hidden="true" />
      </Button>
      {rejected === null && (
        <label className="upload-row-id" htmlFor={inputId}>
          <span className="upload-row-id-label">ID</span>
          <Input
            id={inputId}
            type="text"
            className="mono h-7 md:text-sm"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={id}
            disabled={disabled}
            aria-label={`ID for ${name}`}
            aria-invalid={status === 'error' || undefined}
            onChange={(event) => onIdChange(event.target.value)}
          />
        </label>
      )}
      {problem && <span className="upload-row-problem">{problem}</span>}
    </li>
  )
}
