import './deck-progress.css'
import { useDeckProgress } from '../../api/artifacts.ts'
import { forecastDays, hasStudied, retentionSummary, stageParts } from './deckProgress.logic.ts'

/** How a deck is doing in spaced review; shown on its cover once any card has been studied. */
export function DeckProgress({ artifactId }: { artifactId: string }) {
  const { data: progress } = useDeckProgress(artifactId)
  if (!progress || !hasStudied(progress)) return null

  const retention = retentionSummary(progress)
  const stages = stageParts(progress)
  const week = forecastDays(progress, new Date())
  const busiest = Math.max(1, ...week.map((d) => d.count))
  const stageText = stages.map((s) => `${s.label} ${s.count}`).join(', ')

  return (
    <section className="deck-progress" aria-label="Progress">
      <h2 className="deck-progress-title">Progress</h2>
      {retention.kind === 'measured' ? (
        <p className="deck-progress-retention">
          <span className="deck-progress-figure tabular">{retention.percent}%</span>
          <span>
            remembered over the last {retention.days} days
            <span className="deck-progress-sub">
              {progress.retention.remembered} of {retention.reviews}{' '}
              {retention.reviews === 1 ? 'review' : 'reviews'} of cards you had learned
            </span>
          </span>
        </p>
      ) : (
        <p className="deck-progress-sub">
          How much you remember shows once studied cards come back for review.
        </p>
      )}
      {retention.kind === 'measured' && retention.low && (
        <p className="deck-progress-hint">
          Spaced review aims for about 90%. Cards that keep slipping usually need rewording or a
          better grasp of the idea; the Slipped list after a review can quiz or rework them with
          Corvus.
        </p>
      )}

      <div className="deck-progress-stages" role="img" aria-label={`Cards by stage: ${stageText}`}>
        {stages
          .filter((s) => s.count > 0)
          .map((s) => (
            <span
              key={s.key}
              className={`deck-progress-stage deck-progress-stage--${s.key}`}
              style={{ flexGrow: s.count }}
            />
          ))}
      </div>
      <ul className="deck-progress-legend">
        {stages.map((s) => (
          <li key={s.key}>
            <span
              className={`deck-progress-dot deck-progress-stage--${s.key}`}
              aria-hidden="true"
            />
            {s.label} <span className="tabular">{s.count}</span>
          </li>
        ))}
      </ul>

      <h3 className="deck-progress-subtitle">Due over the next {week.length} days</h3>
      <ol className="deck-progress-week">
        {week.map((day) => (
          <li key={day.key} aria-label={`${day.label}: ${day.count} due`}>
            <span className="deck-progress-count tabular" aria-hidden="true">
              {day.count}
            </span>
            <span className="deck-progress-bar" aria-hidden="true">
              <span style={{ height: `${(day.count / busiest) * 100}%` }} />
            </span>
            <span className="deck-progress-day" aria-hidden="true">
              {day.label}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
