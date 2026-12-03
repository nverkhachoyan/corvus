import './annotation.css'
import { useAnnotations } from '../../api/annotations.ts'
import { useBook } from '../../api/books.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useCompanionStore } from '../../state/companion.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { placeLabel, tagCounts } from './notes.logic.ts'
import { useOpenRef } from './useOpenRef.ts'

/**
 * Your tags and notes on a book (M16), in book order, filtered by tag. Each opens its paragraph
 * in the Reader, beside this panel.
 */
export function NotesPanel({ bookId }: { bookId: string }) {
  const pickedTag = useCompanionStore((s) => s.notesTag)
  const setTag = useCompanionStore((s) => s.setNotesTag)
  const query = useAnnotations({ source: bookId })
  const book = useBook(bookId).data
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
    return (
      <StateLine className="notes-state">
        Tag a paragraph or add a note to it, and it shows up here.
      </StateLine>
    )
  }

  return (
    <div className="notes">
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
                sourceIds={[]}
                activeRef={null}
                onSelectRef={() => {}}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
