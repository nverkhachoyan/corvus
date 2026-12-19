import './add-source-form.css'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useImportWebsite } from '../../api/sources.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { isWebsiteUrl, suggestWebsiteId } from './websiteSource.logic.ts'

type WebsiteSourceFormProps = {
  onAdded: (sourceIds: string[]) => void
  onCancel: () => void
  className?: string
  /** Rendered first inside the form, such as a dialog's title bar. */
  head?: ReactNode
}

/**
 * A website as a book: the server fetches the page, turns it into Markdown and splits it into
 * chapters, one per `<h1>` of a long page or one per page a contents page links to.
 */
export function WebsiteSourceForm({ onAdded, onCancel, className, head }: WebsiteSourceFormProps) {
  const [url, setUrl] = useState('')
  const [idDraft, setIdDraft] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<'url' | 'id' | null>(null)
  /** Set once the book is added with something left out: shown before closing. */
  const [added, setAdded] = useState<{ id: string; chapters: number; warnings: string[] } | null>(
    null,
  )
  const urlInputRef = useRef<HTMLInputElement | null>(null)

  const importMutation = useImportWebsite()
  const submitting = importMutation.isPending
  const suggestedId = suggestWebsiteId(url)
  const id = idDraft ?? suggestedId

  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) {
      urlInputRef.current?.focus()
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const form = event.currentTarget
    if (added) {
      onAdded([added.id])
      return
    }
    setFormError(null)
    setErrorField(null)
    if (!isWebsiteUrl(url)) {
      setFormError('Enter a web address starting with http:// or https://.')
      setErrorField('url')
      urlInputRef.current?.focus()
      return
    }
    if (!id.trim()) {
      setFormError('Source ID is required.')
      setErrorField('id')
      form.querySelector<HTMLElement>('#website-id')?.focus()
      return
    }
    try {
      const result = await importMutation.mutateAsync({
        id: id.trim(),
        url: url.trim(),
        ...(title.trim() ? { title: title.trim() } : {}),
      })
      if (result.warnings.length === 0) {
        onAdded([result.source.id])
        return
      }
      setAdded({ id: result.source.id, chapters: result.chapters, warnings: result.warnings })
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to import the website')
    }
  }

  return (
    <form
      className={className ? `source-form ${className}` : 'source-form'}
      onSubmit={handleSubmit}
      noValidate
    >
      {head}
      <div className="source-form-body">
        {formError && (
          <StateLine id="website-form-error" error>
            {formError}
          </StateLine>
        )}
        {submitting && <StateLine>Fetching the pages and splitting them into chapters…</StateLine>}
        {added && (
          <div className="website-form-added">
            <StateLine>
              {`Added ${added.id} with ${added.chapters} ${added.chapters === 1 ? 'chapter' : 'chapters'}. Some things were left out:`}
            </StateLine>
            <ul className="website-form-warnings">
              {added.warnings.slice(0, 8).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
              {added.warnings.length > 8 && <li>…and {added.warnings.length - 8} more</li>}
            </ul>
          </div>
        )}

        <div className="source-form-main">
          <div className="form-field">
            <Label htmlFor="website-url" className="form-label">
              Web address
            </Label>
            <Input
              ref={urlInputRef}
              id="website-url"
              type="url"
              inputMode="url"
              className="mono"
              placeholder="https://beej.us/guide/bgc/html/"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={url}
              disabled={submitting || added !== null}
              aria-invalid={errorField === 'url' || undefined}
              aria-describedby={
                errorField === 'url' ? 'website-url-help website-form-error' : 'website-url-help'
              }
              onChange={(event) => {
                setUrl(event.target.value)
                if (errorField === 'url') setErrorField(null)
              }}
              required
            />
            <span id="website-url-help" className="form-help">
              A long page becomes a chapter per top heading. A contents page becomes a chapter per
              page it links to.
            </span>
          </div>

          <div className="form-field">
            <Label htmlFor="website-id" className="form-label">
              ID
            </Label>
            <Input
              id="website-id"
              type="text"
              className="mono"
              placeholder="bgc"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={id}
              disabled={submitting || added !== null}
              aria-invalid={errorField === 'id' || undefined}
              aria-describedby={
                errorField === 'id' ? 'website-id-help website-form-error' : 'website-id-help'
              }
              onChange={(event) => {
                const next = event.target.value
                // Typing the suggestion back lets it follow the address again.
                setIdDraft(next === suggestedId ? null : next)
                if (errorField === 'id') setErrorField(null)
              }}
              required
            />
            <span id="website-id-help" className="form-help">
              Cited as <code className="mono">{id || 'id'}:ch01/…</code>
            </span>
          </div>
        </div>

        <div className="form-field">
          <Label htmlFor="website-title" className="form-label">
            Title
          </Label>
          <Input
            id="website-title"
            type="text"
            placeholder="From the page"
            value={title}
            disabled={submitting || added !== null}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
      </div>

      <div className="source-form-actions">
        {!added && (
          <Button type="button" variant="ghost" disabled={submitting} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={submitting}>
          {added ? 'Done' : submitting ? 'Importing…' : 'Import'}
        </Button>
      </div>
    </form>
  )
}
