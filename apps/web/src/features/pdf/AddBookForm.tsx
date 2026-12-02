import type { IngestAddRequest } from '@corvus/shared/ingest'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useNotebooks } from '../../api/notebooks.ts'
import { useStatus } from '../../api/status.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { bookIdFrom, titleFromFile } from './pdfJob.logic.ts'

const NEW = '__new__'

type AddBookFormProps = {
  file: string
  /** Title and author from the PDF's document info, when it has them. */
  pdfTitle?: string | null
  pdfAuthor?: string | null
  notebookId: string
  busy: boolean
  error: string | null
  onAdd: (request: IngestAddRequest) => void
}

/** The book's title, author, id and notebook; adding writes every extracted chapter. */
export function AddBookForm({
  file,
  pdfTitle,
  pdfAuthor,
  notebookId,
  busy,
  error,
  onAdd,
}: AddBookFormProps) {
  const id = useId()
  const notebooks = useNotebooks().data ?? []
  const notebookItems = [
    ...notebooks.map((n) => ({ value: n.id, label: n.name })),
    { value: NEW, label: 'A new notebook…' },
  ]
  const taken = (useStatus().data?.sources ?? []).map((s) => s.id)
  const [title, setTitle] = useState(() => pdfTitle?.trim() || titleFromFile(file))
  const [author, setAuthor] = useState(() => pdfAuthor?.trim() ?? '')
  const [bookId, setBookId] = useState<string | null>(null)
  const [notebook, setNotebook] = useState(notebookId)
  const [notebookName, setNotebookName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [advanced, setAdvanced] = useState(false)
  const shownId = bookId ?? bookIdFrom(title, taken)

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!title.trim()) {
      setProblem('A book needs a title.')
      return
    }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(shownId)) {
      setProblem('The id is lowercase letters, digits and hyphens.')
      return
    }
    if (notebook === NEW && !notebookName.trim()) {
      setProblem('Name the new notebook.')
      return
    }
    setProblem(null)
    onAdd({
      bookId: shownId,
      title: title.trim(),
      ...(author.trim() ? { author: author.trim() } : {}),
      ...(notebook === NEW ? { notebookName: notebookName.trim() } : { notebookId: notebook }),
    })
  }

  return (
    <form className="pdf-add" onSubmit={submit} noValidate>
      <label className="form-field" htmlFor={`${id}-title`}>
        <span className="form-label">Title</span>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={300}
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="form-field" htmlFor={`${id}-author`}>
        <span className="form-label">Author</span>
        <Input
          id={`${id}-author`}
          value={author}
          maxLength={300}
          disabled={busy}
          onChange={(e) => setAuthor(e.target.value)}
        />
      </label>
      <div className="form-field">
        <span id={`${id}-notebook-label`} className="form-label">
          Notebook
        </span>
        <Select
          items={notebookItems}
          value={notebook}
          disabled={busy}
          onValueChange={(next) => {
            if (next !== null) setNotebook(next)
          }}
        >
          <SelectTrigger
            id={`${id}-notebook`}
            aria-labelledby={`${id}-notebook-label`}
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start">
            {notebookItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {notebook === NEW && (
        <label className="form-field" htmlFor={`${id}-notebook-name`}>
          <span className="form-label">New notebook’s name</span>
          <Input
            id={`${id}-notebook-name`}
            value={notebookName}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setNotebookName(e.target.value)}
          />
        </label>
      )}
      <div className="pdf-advanced">
        <Button
          type="button"
          variant="ghost"
          aria-expanded={advanced}
          onClick={() => setAdvanced((open) => !open)}
        >
          Advanced
        </Button>
        {advanced && (
          <div className="form-field">
            <label className="form-label" htmlFor={`${id}-book-id`}>
              Source id
            </label>
            <Input
              id={`${id}-book-id`}
              className="mono"
              value={shownId}
              aria-describedby={`${id}-book-id-help`}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => setBookId(e.target.value)}
            />
            <span id={`${id}-book-id-help`} className="form-help">
              Citations name the book by it.
            </span>
          </div>
        )}
      </div>
      {(problem ?? error) && <StateLine error>{problem ?? error}</StateLine>}
      <div className="pdf-actions">
        <Button type="submit" disabled={busy}>
          {busy ? 'Adding…' : 'Add the book'}
        </Button>
      </div>
    </form>
  )
}
