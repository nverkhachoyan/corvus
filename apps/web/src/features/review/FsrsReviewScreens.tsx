import type { FsrsRating } from '@corvus/shared/artifacts'
import type { RefObject } from 'react'
import { Markdown } from '../../ui/Markdown.tsx'
import {
  type DueSession,
  formatFsrsInterval,
  formatNextDue,
  STATE_LABELS,
} from './dueQueue.logic.ts'
import { Citations, type RefProps, StudyProgress, StudyScreen } from './StudyChrome.tsx'

const RATING_BUTTONS: readonly { rating: FsrsRating; label: string; keyHint: string }[] = [
  { rating: 'again', label: 'Again', keyHint: '1' },
  { rating: 'hard', label: 'Hard', keyHint: '2' },
  { rating: 'good', label: 'Good', keyHint: '3' },
  { rating: 'easy', label: 'Easy', keyHint: '4' },
]

export function FsrsCardScreen({
  session,
  showDeckTitle,
  submitting,
  error,
  bodyRef,
  setFocusTarget,
  onReveal,
  onRate,
  onLeave,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  session: DueSession
  showDeckTitle?: boolean
  submitting: boolean
  error: string | null
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onReveal: () => void
  onRate: (rating: FsrsRating) => void
  onLeave: () => void
}) {
  const item = session.queue[0]
  if (!item) return null

  const currentNumber = Math.min(session.totalInitial, session.completedCount + 1)

  return (
    <StudyScreen
      label="Daily review"
      bodyRef={bodyRef}
      head={
        <StudyProgress
          done={session.completedCount}
          current={currentNumber}
          total={session.totalInitial}
          noun="Card"
          onClose={onLeave}
        />
      }
      foot={
        session.revealed ? (
          <fieldset className="study-fsrs-rates" aria-label="Rate recall">
            {RATING_BUTTONS.map(({ rating, label, keyHint }) => {
              const preview = item.previews[rating]
              const interval = formatFsrsInterval(preview.intervalMs)
              return (
                <button
                  key={rating}
                  type="button"
                  className={`study-btn study-btn--secondary study-fsrs-btn study-fsrs-btn--${rating}`}
                  disabled={submitting}
                  onClick={() => onRate(rating)}
                >
                  <span className="study-fsrs-btn-label">
                    <span className="study-fsrs-key" aria-hidden="true">
                      {keyHint}
                    </span>
                    {label}
                  </span>
                  <span className="study-fsrs-interval tabular">{interval}</span>
                </button>
              )
            })}
          </fieldset>
        ) : (
          <button type="button" className="study-btn study-btn--primary" onClick={onReveal}>
            Show answer
          </button>
        )
      }
    >
      <p className="sr-only" aria-live="polite">
        {session.revealed ? 'Answer shown.' : ''}
      </p>
      {error && (
        <p className="study-score-error" role="alert">
          {error}
        </p>
      )}
      <div
        key={`${item.artifactId}:${item.cardIndex}:${item.schedule.reps}`}
        className={session.revealed ? 'study-card study-card--revealed' : 'study-card'}
      >
        {!session.revealed && (
          <button
            type="button"
            className="study-card-reveal"
            tabIndex={-1}
            aria-hidden="true"
            onClick={onReveal}
          />
        )}
        <div className="study-card-meta">
          <span className={`study-card-badge study-card-badge--${item.schedule.state}`}>
            {STATE_LABELS[item.schedule.state]}
          </span>
          {showDeckTitle && <span className="study-card-deck">{item.deckTitle}</span>}
        </div>
        <div
          className="study-card-front"
          tabIndex={-1}
          ref={session.revealed ? undefined : setFocusTarget}
        >
          <Markdown
            content={item.card.front}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        </div>
        {session.revealed && (
          <div className="study-card-back" tabIndex={-1} ref={setFocusTarget}>
            <Markdown
              content={item.card.back}
              sourceIds={sourceIds}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
            <Citations
              refs={item.card.citations}
              shownIn={item.card.back}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
          </div>
        )}
      </div>
    </StudyScreen>
  )
}

export function FsrsCompleteScreen({
  session,
  nextDueAt,
  bodyRef,
  setFocusTarget,
  onDone,
}: {
  session: DueSession
  nextDueAt: string | null
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onDone: () => void
}) {
  const nextLabel = formatNextDue(nextDueAt)
  return (
    <StudyScreen
      label="Daily review"
      bodyRef={bodyRef}
      head={
        <StudyProgress
          done={session.totalInitial}
          current={session.totalInitial}
          total={session.totalInitial}
          noun="Card"
          onClose={onDone}
        />
      }
      foot={
        <button type="button" className="study-btn study-btn--primary" onClick={onDone}>
          Done
        </button>
      }
    >
      <div className="study-score" tabIndex={-1} ref={setFocusTarget}>
        <p className="study-score-value tabular">{session.completedCount}</p>
        <p className="study-score-label">
          {session.completedCount === 1 ? 'Card reviewed' : 'Cards reviewed'}
        </p>
        {nextLabel && <p className="study-score-note">Next review {nextLabel}</p>}
      </div>
      <dl className="study-fsrs-summary" aria-label="Session ratings">
        {RATING_BUTTONS.map(({ rating, label }) => (
          <div key={rating} className="study-fsrs-stat">
            <dt>{label}</dt>
            <dd className="tabular">{session.counts[rating]}</dd>
          </div>
        ))}
      </dl>
    </StudyScreen>
  )
}
