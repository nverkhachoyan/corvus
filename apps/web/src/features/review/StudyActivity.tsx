import './study-activity.css'
import { MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { useStudyActivity } from '../../api/activity.ts'
import { sendToChat } from '../../state/draft.ts'
import { StudySectionHead } from './StudyChrome.tsx'
import {
  activityWeeks,
  gridSummary,
  recentFigures,
  recentLine,
  streakLine,
  WEEK_PROMPT,
} from './studyActivity.logic.ts'

/** The notebook's study over the last weeks; shown on Daily review once anything was studied. */
export function StudyActivity() {
  const { data: activity } = useStudyActivity()
  const [asked, setAsked] = useState(false)
  if (!activity?.lastStudied) return null

  const weeks = activityWeeks(activity.days)
  const figures = recentFigures(activity)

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
      <div className="study-activity-grid" role="img" aria-label={gridSummary(activity)}>
        {weeks.map((week) => (
          <div key={week.find((c) => c)?.date} className="study-activity-week">
            {week.map((cell, i) =>
              cell ? (
                <span
                  key={cell.date}
                  className="study-activity-day"
                  data-level={cell.level}
                  data-date={cell.date}
                  title={cell.label}
                />
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: padding cells have no identity
                <span key={`pad-${i}`} className="study-activity-day study-activity-pad" />
              ),
            )}
          </div>
        ))}
      </div>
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
