import './annotation.css'
import { studyNotesFileName } from '@corvus/shared/books'
import { useState } from 'react'
import { useAnnotations } from '../../api/annotations.ts'
import {
  fetchStudyNotes,
  studyNotesUrl,
  useBook,
  useBookRecalls,
  useBookTerms,
} from '../../api/books.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { copyToClipboard } from '../../lib/clipboard.ts'
import { useCompanionStore } from '../../state/companion.ts'
import { useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { placeLabel, tagCounts } from './notes.logic.ts'
import { useOpenRef } from './useOpenRef.ts'

export function NotesPanel({ bookId }: { bookId: string }) {
  const pickedTag = useCompanionStore((s) => s.notesTag)
  const setTag = useCompanionStore((s) => s.setNotesTag)
  const query = useAnnotations({ source: bookId })
  const book = useBook(bookId).data
  const termCount = useBookTerms(bookId).data?.length ?? 0
  const recallCount = useBookRecalls(bookId).data?.length ?? 0
  const sourceIds = useStatus().data?.sources.map((s) => s.id) ?? []
  const openRef = useOpenRef()
  const all = query.data ?? []
  const tags = tagCounts(all)
  // A tag picked elsewhere (the notebook home) that this book doesn't use filters nothing.
  const tag = pickedTag && tags.some((t) => t.tag === pickedTag) ? pickedTag : null
  const shown = tag ? all.filter((a) => a.tags.includes(tag)) : all

  if (query.error) {
    return (
      <StateLine className="notes-state" error onRetry={() => void query.refetch()}>
        {queryErrorMessage(query.error, 'Couldn’t load your notes')}
      </StateLine>
    )
  }
  if (query.isPending) return <StateLine className="notes-state">Loading notes…</StateLine>
  if (all.length === 0) {
    const hint = (
      <StateLine className="notes-state">
        Tag a paragraph or add a note to it, and it shows up here.
      </StateLine>
    )
    if (termCount === 0 && recallCount === 0) return hint
    return (
      <div className="notes">
        {hint}
        <NotesExport bookId={bookId} title={book?.title} tag={null} />
      </div>
    )
  }

  return (
    <div className="notes">
      <NotesExport bookId={bookId} title={book?.title} tag={tag} />
      <fieldset className="notes-tags">
        <legend className="sr-only">Filter by tag</legend>
        <button
          type="button"
          className="notes-tag"
          aria-pressed={tag === null}
          onClick={() => setTag(null)}
        >
          All <span className="tabular">{all.length}</span>
        </button>
        {tags.map((t) => (
          <button
            key={t.tag}
            type="button"
            className="notes-tag"
            aria-pressed={tag === t.tag}
            onClick={() => setTag(tag === t.tag ? null : t.tag)}
          >
            #{t.tag} <span className="tabular">{t.count}</span>
          </button>
        ))}
      </fieldset>
      <ul className="notes-list" aria-label="Notes, in book order">
        {shown.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="notes-item"
              onClick={() => openRef(`${a.sourceId}:${a.path}#${a.block}`)}
            >
              <span className="notes-place">{placeLabel(book, a.path)}</span>
              {a.quote && <span className="notes-quote">“{a.quote}”</span>}
              {a.tags.length > 0 && (
                <span className="notes-item-tags">
                  {a.tags.map((t) => (
                    <span key={t} className="annotation-chip">
                      #{t}
                    </span>
                  ))}
                </span>
              )}
              {a.stale && <span className="notes-stale">passage changed</span>}
            </button>
            {a.note && (
              <Markdown
                className="notes-note"
                content={a.note}
                sourceIds={sourceIds}
                activeRef={null}
                onSelectRef={openRef}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

type ExportState = { busy: boolean; message: string | null }

/** Copy or download the book's notes, key terms and recall gaps as Markdown. */
function NotesExport({
  bookId,
  title,
  tag,
}: {
  bookId: string
  title: string | undefined
  tag: string | null
}) {
  const notebookId = useNotebookId()
  const [state, setState] = useState<ExportState>({ busy: false, message: null })
  const url = studyNotesUrl(notebookId, bookId, tag)

  const copy = async () => {
    setState({ busy: true, message: null })
    try {
      const copied = await copyToClipboard(await fetchStudyNotes(url))
      setState({
        busy: false,
        message: copied ? 'Copied as Markdown.' : 'Couldn’t copy. Download the file instead.',
      })
    } catch (err) {
      const reason = queryErrorMessage(err, 'Something went wrong.')
      setState({ busy: false, message: `Couldn’t export your notes. ${reason}` })
    }
  }

  return (
    <div className="notes-export">
      <span className="notes-export-label">
        {tag ? `Export notes tagged #${tag}` : 'Export notes, key terms and recalls'}
      </span>
      <button
        type="button"
        className="notes-export-action"
        disabled={state.busy}
        onClick={() => void copy()}
      >
        Copy as Markdown
      </button>
      <a className="notes-export-action" href={url} download={studyNotesFileName(title ?? bookId)}>
        Download .md
      </a>
      <span className="notes-export-status" role="status">
        {state.message}
      </span>
    </div>
  )
}
