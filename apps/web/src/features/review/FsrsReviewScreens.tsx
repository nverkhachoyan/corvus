import type { DueFlashcardDto, FsrsRating } from '@corvus/shared/artifacts'
import { Undo2 } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { splitLead } from '../../lib/study.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { dueDrillPrompt, reworkPrompt } from './drill.logic.ts'
import {
  type DueSession,
  formatFsrsInterval,
  formatNextDue,
  isChronicLapse,
  STATE_LABELS,
} from './dueQueue.logic.ts'
import { StudyButton } from './StudyButton.tsx'
import {
  Citations,
  type RefProps,
  ReviewRow,
  StudyProgress,
  StudyScreen,
  StudySectionHead,
} from './StudyChrome.tsx'
import { AnswerBox, AskButton, TypedAnswerShown } from './TypedAnswer.tsx'
import { comparePrompt } from './typedAnswer.logic.ts'
import { useSwipeToRate } from './useSwipeToRate.ts'

const NO_SOURCES: readonly string[] = []

function forgottenLabel(lapses: number): string {
  return lapses === 1 ? 'Forgotten once' : `Forgotten ${lapses}×`
}

function forgottenSpoken(lapses: number): string {
  return lapses === 1 ? 'Forgotten once' : `Forgotten ${lapses} times`
}

const RATING_LABELS: Record<FsrsRating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
}

const RATING_HOVER: Record<FsrsRating, string> = {
  again: 'hover:border-[var(--danger)] hover:bg-[var(--danger-soft)]',
  hard: '',
  good: 'hover:border-[var(--success)] hover:bg-[var(--success-soft)]',
  easy: '',
}

const RATING_BUTTONS: readonly { rating: FsrsRating; label: string; keyHint: string }[] = [
  { rating: 'again', label: RATING_LABELS.again, keyHint: '1' },
  { rating: 'hard', label: RATING_LABELS.hard, keyHint: '2' },
  { rating: 'good', label: RATING_LABELS.good, keyHint: '3' },
  { rating: 'easy', label: RATING_LABELS.easy, keyHint: '4' },
]

function UndoRatingButton({
  session,
  disabled,
  onUndo,
}: {
  session: DueSession
  disabled: boolean
  onUndo: () => void
}) {
  const last = session.lastRating
  if (!last) return null
  const label = RATING_LABELS[last.rating]
  return (
    <button
      type="button"
      className="study-undo"
      disabled={disabled}
      onClick={onUndo}
      aria-keyshortcuts="Z"
      aria-label={`Undo ${label} on the last card`}
    >
      <Undo2 size={14} aria-hidden="true" />
      Undo {label}
      <span className="study-fsrs-key" aria-hidden="true">
        Z
      </span>
    </button>
  )
}

export function FsrsCardScreen({
  session,
  showDeckTitle,
  submitting,
  error,
  bodyRef,
  setFocusTarget,
  onReveal,
  onRate,
  onUndo,
  onLeave,
  typing,
  typed,
  onType,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  session: DueSession
  showDeckTitle?: boolean
  /** The learner types each answer before turning the card. */
  typing: boolean
  typed: string
  onType: (text: string) => void
  submitting: boolean
  error: string | null
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onReveal: () => void
  onRate: (rating: FsrsRating) => void
  onUndo: () => void
  onLeave: () => void
}) {
  const item = session.queue[0]
  const swipe = useSwipeToRate({
    enabled: item !== undefined && session.revealed && !submitting,
    labels: { left: RATING_LABELS.again, right: RATING_LABELS.good },
    onSwipe: (side) => onRate(side === 'left' ? 'again' : 'good'),
  })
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
                <StudyButton
                  tone="secondary"
                  className={`study-fsrs-btn study-fsrs-btn--${rating} gap-0.5 text-base ${RATING_HOVER[rating]}`}
                  key={rating}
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
                </StudyButton>
              )
            })}
          </fieldset>
        ) : (
          <StudyButton tone="primary" onClick={onReveal}>
            Show answer
          </StudyButton>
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
      <UndoRatingButton session={session} disabled={submitting} onUndo={onUndo} />
      <div
        key={`${item.artifactId}:${item.cardIndex}:${item.schedule.reps}`}
        className={session.revealed ? 'study-card study-card--revealed' : 'study-card'}
        {...swipe}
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
          {isChronicLapse(item.schedule.lapses) && (
            <span
              className="study-card-lapses"
              title="This card keeps slipping. Turn it to rework it with Corvus."
            >
              <span aria-hidden="true">{forgottenLabel(item.schedule.lapses)}</span>
              <span className="sr-only">{forgottenSpoken(item.schedule.lapses)}</span>
            </span>
          )}
          {showDeckTitle && <span className="study-card-deck">{item.deckTitle}</span>}
        </div>
        <div
          className="study-card-front"
          tabIndex={-1}
          ref={session.revealed || typing ? undefined : setFocusTarget}
        >
          <Markdown
            content={item.card.front}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        </div>
        {typing && !session.revealed && (
          <AnswerBox
            value={typed}
            onChange={onType}
            onSubmit={onReveal}
            inputRef={setFocusTarget}
          />
        )}
        {typing && session.revealed && (
          <TypedAnswerShown
            value={typed}
            comparePrompt={comparePrompt({
              deckTitle: item.deckTitle,
              deckId: item.artifactId,
              cardIndex: item.cardIndex,
              card: item.card,
              typed,
              ratings: 'spaced',
            })}
          />
        )}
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
            {isChronicLapse(item.schedule.lapses) && (
              <AskButton prompt={reworkPrompt(item)} label="Rework with Corvus" />
            )}
          </div>
        )}
      </div>
    </StudyScreen>
  )
}

function SlippedRow({
  item,
  showDeckTitle,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & { item: DueFlashcardDto; showDeckTitle: boolean }) {
  const { lead, rest } = splitLead(item.card.front)
  const meta = [
    showDeckTitle ? item.deckTitle : null,
    item.schedule.lapses > 0 ? forgottenSpoken(item.schedule.lapses) : null,
  ].filter((m): m is string => m !== null)
  return (
    <ReviewRow summary={lead}>
      {meta.length > 0 && <p className="study-slip-meta">{meta.join(' · ')}</p>}
      {rest && (
        <Markdown
          content={rest}
          sourceIds={NO_SOURCES}
          activeRef={null}
          onSelectRef={onSelectRef}
        />
      )}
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
      {isChronicLapse(item.schedule.lapses) && (
        <AskButton prompt={reworkPrompt(item)} label="Rework with Corvus" />
      )}
    </ReviewRow>
  )
}

export function FsrsCompleteScreen({
  session,
  showDeckTitle = false,
  nextDueAt,
  bodyRef,
  setFocusTarget,
  undoing,
  undoError,
  onUndo,
  onDone,
  sourceIds,
  activeRef,
  onSelectRef,
  after,
}: RefProps & {
  session: DueSession
  showDeckTitle?: boolean
  nextDueAt: string | null
  /** More to study once the cards are done. */
  after?: ReactNode
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  undoing: boolean
  undoError: string | null
  onUndo: () => void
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
        <StudyButton tone="primary" onClick={onDone}>
          Done
        </StudyButton>
      }
    >
      {undoError && (
        <p className="study-score-error" role="alert">
          {undoError}
        </p>
      )}
      <UndoRatingButton session={session} disabled={undoing} onUndo={onUndo} />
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
      {session.missed.length > 0 && (
        <section className="study-review" aria-labelledby="study-slipped-title">
          <StudySectionHead
            id="study-slipped-title"
            title="Slipped this session"
            drillPrompt={dueDrillPrompt(session.missed)}
          />
          <ol className="study-review-list">
            {session.missed.map((item) => (
              <SlippedRow
                key={`${item.artifactId}:${item.cardIndex}`}
                item={item}
                showDeckTitle={showDeckTitle}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
              />
            ))}
          </ol>
        </section>
      )}
      {after}
    </StudyScreen>
  )
}
