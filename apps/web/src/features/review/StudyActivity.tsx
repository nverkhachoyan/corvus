import './study-activity.css'
import type { ActivitySectionDto } from '@corvus/shared/study-activity'
import { MessagesSquare, Sparkles, X } from 'lucide-react'
import { type KeyboardEvent, useRef, useState } from 'react'
import { useActivityDay, useStudyActivity } from '../../api/activity.ts'
import { sendToChat } from '../../state/draft.ts'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { sectionSlug } from '../reader/book.logic.ts'
import { StudySectionHead } from './StudyChrome.tsx'
import {
  activityWeeks,
  canQuizDay,
  dayHeading,
  dayIsEmpty,
  dayQuizPrompt,
  dayShowsBooks,
  gridSummary,
  moveDay,
  quizScores,
  RECALL_RESULT,
  recentFigures,
  recentLine,
  sectionName,
  streakLine,
  WEEK_PROMPT,
} from './studyActivity.logic.ts'

/** The notebook's study over the last weeks; shown on Daily review once anything was studied. */
export function StudyActivity() {
  const { data: activity } = useStudyActivity()
  const [asked, setAsked] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  if (!activity?.lastStudied) return null

  const weeks = activityWeeks(activity.days)
  const figures = recentFigures(activity)
  const dates = activity.days.map((d) => d.date)
  const current = [focused, open, activity.lastStudied].find((d) => d && dates.includes(d))

  const focusDay = (date: string) => {
    setFocused(date)
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus()
  }
  const close = () => {
    const was = open
    setOpen(null)
    if (was) focusDay(was)
  }
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      close()
      return
    }
    if (!current) return
    const next = moveDay(dates, current, event.key)
    if (!next) return
    event.preventDefault()
    focusDay(next)
  }

  return (
    <section className="study-review study-activity" aria-labelledby="study-activity-title">
      <StudySectionHead id="study-activity-title" title="Activity" drillPrompt={null}>
        <button
          type="button"
          className="study-drill"
          disabled={asked}
          onClick={() => {
            setAsked(true)
            sendToChat(WEEK_PROMPT, { send: true })
          }}
        >
          <MessagesSquare size={14} aria-hidden="true" />
          {asked ? 'Asked in chat' : 'Talk over my week'}
        </button>
      </StudySectionHead>
      <p className="study-activity-streak">
        <strong>{streakLine(activity)}</strong>
        <span aria-hidden="true"> · </span>
        <span>{recentLine(activity)}</span>
      </p>
      <div
        ref={grid}
        className="study-activity-grid"
        role="toolbar"
        aria-label={`${gridSummary(activity)} Choose a day to see what was studied.`}
        onKeyDown={onGridKey}
      >
        <div className="study-activity-weekdays" aria-hidden="true">
          <span>M</span>
          <span />
          <span>W</span>
          <span />
          <span>F</span>
          <span />
          <span />
        </div>
        {weeks.map((week) => (
          <div key={week.find((c) => c)?.date} className="study-activity-week">
            {week.map((cell, i) =>
              cell ? (
                <button
                  type="button"
                  key={cell.date}
                  className="study-activity-day"
                  data-level={cell.level}
                  data-date={cell.date}
                  title={cell.label}
                  aria-label={cell.label}
                  aria-pressed={open === cell.date}
                  tabIndex={cell.date === current ? 0 : -1}
                  onFocus={() => setFocused(cell.date)}
                  onClick={() => setOpen(open === cell.date ? null : cell.date)}
                />
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: padding cells have no identity
                <span key={`pad-${i}`} className="study-activity-day study-activity-pad" />
              ),
            )}
          </div>
        ))}
      </div>
      <div className="study-activity-legend" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className="study-activity-day" data-level={level} />
        ))}
        <span>More</span>
      </div>
      {open && <ActivityDay date={open} onClose={close} />}
      {figures.length > 0 && (
        <dl className="study-activity-figures">
          {figures.map((f) => (
            <div key={f.key} className="study-activity-figure">
              <dt className="tabular">{f.value}</dt>
              <dd>{f.label}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function ActivityDay({ date, onClose }: { date: string; onClose: () => void }) {
  const notebookId = useNotebookId()
  const dayQuery = useActivityDay(date)
  const { data: day, isError } = dayQuery
  const [askedFor, setAskedFor] = useState<string | null>(null)
  const heading = dayHeading(date)
  const showBooks = day ? dayShowsBooks(day) : false
  const asked = askedFor === date

  const quizDay = () => {
    if (!day) return
    const { text, sections } = dayQuizPrompt(day)
    setAskedFor(date)
    sendToChat(text, {
      send: true,
      context: sections.map((s) => ({
        ref: `${s.bookId}:${s.file}`,
        label: sectionName(s),
        quote: null,
        kind: 'section' as const,
      })),
    })
  }

  const sectionLink = (s: ActivitySectionDto) => {
    const name = sectionName(s)
    const book = showBooks ? <span className="study-activity-book"> · {s.bookTitle}</span> : null
    if (!s.chapter)
      return (
        <>
          {name}
          {book}
        </>
      )
    const href = formatRoute(
      {
        view: 'book',
        bookId: s.bookId,
        chapter: s.chapter,
        section: sectionSlug(s.file),
        at: null,
      },
      notebookId,
    )
    return (
      <>
        <a href={href}>{name}</a>
        {book}
      </>
    )
  }

  return (
    <section
      className="study-activity-detail"
      aria-label={`Studied on ${heading}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <div className="study-activity-detail-head">
        <h3>{heading}</h3>
        <button
          type="button"
          className="study-activity-close"
          aria-label={`Close ${heading}`}
          onClick={onClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {isError ? (
        <StateLine error onRetry={() => void dayQuery.refetch()}>
          This day couldn't be loaded.
        </StateLine>
      ) : !day ? (
        <p className="study-activity-note">Loading…</p>
      ) : dayIsEmpty(day) ? (
        <p className="study-activity-note">Nothing studied this day.</p>
      ) : (
        <dl className="study-activity-lists">
          {day.decks.length > 0 && (
            <div>
              <dt>Cards</dt>
              {day.decks.map((d) => (
                <dd key={d.id}>
                  <a href={formatRoute({ view: 'review', artifactId: d.id }, notebookId)}>
                    {d.title}
                  </a>
                  {` · ${d.cards} ${d.cards === 1 ? 'card' : 'cards'}`}
                </dd>
              ))}
            </div>
          )}
          {day.quizzes.length > 0 && (
            <div>
              <dt>Quizzes</dt>
              {day.quizzes.map((q) => (
                <dd key={q.id}>
                  <a href={formatRoute({ view: 'review', artifactId: q.id }, notebookId)}>
                    {q.title}
                  </a>
                  {` · ${quizScores(q.scores)}`}
                </dd>
              ))}
            </div>
          )}
          {day.recalls.length > 0 && (
            <div>
              <dt>Recall checks</dt>
              {day.recalls.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a section can be recalled twice a day
                <dd key={`${r.bookId}:${r.file}:${i}`}>
                  {sectionLink(r)}
                  {` · ${RECALL_RESULT[r.outcome]}`}
                </dd>
              ))}
            </div>
          )}
          {day.sections.length > 0 && (
            <div>
              <dt>Read for the first time</dt>
              {day.sections.map((s) => (
                <dd key={`${s.bookId}:${s.file}`}>{sectionLink(s)}</dd>
              ))}
            </div>
          )}
        </dl>
      )}
      {day && canQuizDay(day) && (
        <div className="study-activity-detail-actions">
          <button type="button" className="study-drill" disabled={asked} onClick={quizDay}>
            <Sparkles size={14} aria-hidden="true" />
            {asked ? 'Asked in chat' : 'Quiz me on this day'}
          </button>
        </div>
      )}
    </section>
  )
}
