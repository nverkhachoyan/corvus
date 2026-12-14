import type { DueRecallDto } from '@corvus/shared/books'
import { Brain } from 'lucide-react'
import { requestRecall } from '../../state/reading.ts'
import { navigate } from '../../state/route.ts'
import { sectionSlug } from '../reader/book.logic.ts'
import { dueRecallMeta, showsBookTitles } from './dueRecalls.logic.ts'
import { StudySectionHead } from './StudyChrome.tsx'

/** Opens the Reader on a due section with Recall already open. */
export function openDueRecall(item: DueRecallDto): void {
  requestRecall(item.bookId, item.file)
  void navigate({
    view: 'book',
    bookId: item.bookId,
    chapter: item.chapter,
    section: sectionSlug(item.file),
    at: null,
  })
}

export function DueRecallList({ items, title }: { items: readonly DueRecallDto[]; title: string }) {
  const showBook = showsBookTitles(items)
  return (
    <section className="study-review" aria-labelledby="study-recalls-title">
      <StudySectionHead id="study-recalls-title" title={title} drillPrompt={null} />
      <ol className="study-review-list">
        {items.map((item) => (
          <li key={`${item.bookId}:${item.file}`} className="study-recall-item">
            <div className="study-recall-text">
              <p className="study-recall-title">{item.sectionTitle}</p>
              <p className="study-slip-meta">{dueRecallMeta(item, showBook)}</p>
              {item.gaps && <p className="study-slip-meta">Missed last time: {item.gaps}</p>}
            </div>
            <button
              type="button"
              className="study-drill"
              aria-label={`Recall ${item.sectionTitle}`}
              onClick={() => openDueRecall(item)}
            >
              <Brain size={14} aria-hidden="true" />
              Recall
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
