import type { ReadingPlanDto } from '@corvus/shared/books'
import { BookOpen } from 'lucide-react'
import { navigate } from '../../state/route.ts'
import { sectionSlug } from '../reader/book.logic.ts'
import { planReviewMeta } from '../reader/readingPlan.logic.ts'
import { StudySectionHead } from './StudyChrome.tsx'

/** Opens the plan's next section for today in the Reader. */
export function openPlanSection(plan: ReadingPlanDto): void {
  const next = plan.next[0]
  if (!next) return
  void navigate({
    view: 'book',
    bookId: plan.bookId,
    chapter: next.chapter,
    section: sectionSlug(next.file),
    at: null,
  })
}

/** Books whose reading plan has sections left for today, each opening the next one. */
export function ReadingTodayList({ plans }: { plans: readonly ReadingPlanDto[] }) {
  return (
    <section className="study-review" aria-labelledby="study-reading-title">
      <StudySectionHead id="study-reading-title" title="Reading today" drillPrompt={null} />
      <ol className="study-review-list">
        {plans.map((plan) => {
          const next = plan.next[0]
          if (!next) return null
          return (
            <li key={plan.bookId} className="study-recall-item">
              <div className="study-recall-text">
                <p className="study-recall-title">{plan.bookTitle}</p>
                <p className="study-slip-meta">{planReviewMeta(plan)}</p>
                <p className="study-slip-meta">Next: {next.title}</p>
              </div>
              <button
                type="button"
                className="study-drill"
                aria-label={`Read ${next.title}`}
                onClick={() => openPlanSection(plan)}
              >
                <BookOpen size={14} aria-hidden="true" />
                Read
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
