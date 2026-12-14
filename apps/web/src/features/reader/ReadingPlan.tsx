import './reading-plan.css'
import type { ReadingPlanDto } from '@corvus/shared/books'
import { CalendarClock } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useReadingPlans, useSetReadingPlan } from '../../api/books.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { localDate } from '../../lib/time.ts'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { sectionSlug } from './book.logic.ts'
import { formatPlanDate, planPace, planToday } from './readingPlan.logic.ts'

/** A book's finish-by date and today's share of its unopened sections, on a chapter's page. */
export function ReadingPlan({ bookId }: { bookId: string }) {
  const plans = useReadingPlans()
  const [editing, setEditing] = useState(false)
  if (!plans.data) return null
  const plan = plans.data.find((p) => p.bookId === bookId) ?? null

  if (editing) {
    return <PlanForm bookId={bookId} plan={plan} onDone={() => setEditing(false)} />
  }
  if (!plan) {
    return (
      <div className="reading-plan-offer">
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(true)}>
          <CalendarClock size={14} aria-hidden="true" />
          <span>Set a finish date</span>
        </Button>
      </div>
    )
  }
  return <PlanSummary plan={plan} onChange={() => setEditing(true)} />
}

function PlanSummary({ plan, onChange }: { plan: ReadingPlanDto; onChange: () => void }) {
  const notebookId = useNotebookId()
  const today = planToday(plan)
  return (
    <section className="reading-plan" aria-label="Reading plan">
      <div className="reading-plan-head">
        <p className="reading-plan-title">
          <CalendarClock size={15} aria-hidden="true" />
          Finish by {formatPlanDate(plan.finishBy)}
        </p>
        <Button type="button" variant="ghost" size="xs" onClick={onChange}>
          Change
        </Button>
      </div>
      <p className="reading-plan-meta">{planPace(plan)}</p>
      {today && <p className="reading-plan-today">{today}</p>}
      {plan.next.length > 0 && (
        <ol className="reading-plan-next" aria-label="Today's sections">
          {plan.next.map((s) => (
            <li key={s.file}>
              <a
                href={formatRoute(
                  {
                    view: 'book',
                    bookId: plan.bookId,
                    chapter: s.chapter,
                    section: sectionSlug(s.file),
                    at: null,
                  },
                  notebookId,
                )}
              >
                {s.title}
              </a>
              <span className="reading-plan-chapter">{s.chapterTitle}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function PlanForm({
  bookId,
  plan,
  onDone,
}: {
  bookId: string
  plan: ReadingPlanDto | null
  onDone: () => void
}) {
  const inputId = useId()
  const today = localDate()
  const [date, setDate] = useState(plan?.finishBy ?? '')
  const save = useSetReadingPlan(bookId)
  const submit = (finishBy: string | null) => save.mutate(finishBy, { onSuccess: () => onDone() })
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (date) submit(date)
  }
  return (
    <form className="reading-plan reading-plan-form" onSubmit={onSubmit}>
      <label className="reading-plan-title" htmlFor={inputId}>
        <CalendarClock size={15} aria-hidden="true" />
        Finish this book by
      </label>
      <p className="reading-plan-meta">
        Corvus spreads the sections you haven't opened across the days left and shows what to read
        each day, here and in Daily review.
      </p>
      <div className="reading-plan-fields">
        <Input
          id={inputId}
          type="date"
          min={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="reading-plan-date"
        />
        <Button type="submit" size="sm" disabled={!date || date < today || save.isPending}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        {plan && (
          <Button
            type="button"
            variant="ghost-destructive"
            size="sm"
            disabled={save.isPending}
            onClick={() => submit(null)}
          >
            Remove plan
          </Button>
        )}
      </div>
      {save.error && (
        <p className="reading-plan-error" role="alert">
          {queryErrorMessage(save.error, 'Could not save the plan')}
        </p>
      )}
    </form>
  )
}
