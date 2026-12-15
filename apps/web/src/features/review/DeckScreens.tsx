import type { Flashcard } from '@corvus/shared/artifacts'
import { Check, RotateCcw } from 'lucide-react'
import type { RefObject } from 'react'
import { againCards, type CardRating, type DeckRun, splitLead } from '../../lib/study.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { deckDrillPrompt } from './drill.logic.ts'
import {
  Citations,
  type RefProps,
  ReviewRow,
  StudyProgress,
  StudyScreen,
  StudySectionHead,
} from './StudyChrome.tsx'
import { AnswerBox, TypedAnswerShown } from './TypedAnswer.tsx'
import { comparePrompt } from './typedAnswer.logic.ts'
import { useSwipeToRate } from './useSwipeToRate.ts'

const NO_SOURCES: readonly string[] = []

export function DeckCardScreen({
  deckId,
  deckTitle,
  run,
  cards,
  typing,
  typed,
  onType,
  bodyRef,
  setFocusTarget,
  onReveal,
  onRate,
  onLeave,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  deckId: string
  deckTitle: string
  run: DeckRun
  cards: Flashcard[]
  /** The learner types each answer before turning the card. */
  typing: boolean
  typed: string
  onType: (text: string) => void
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onReveal: () => void
  onRate: (rating: CardRating) => void
  onLeave: () => void
}) {
  const total = run.order.length
  const ci = run.order[run.pos]
  const card = ci !== undefined ? cards[ci] : undefined
  const swipe = useSwipeToRate({
    enabled: card !== undefined && run.revealed,
    labels: { left: 'Again', right: 'Got it' },
    onSwipe: (side) => onRate(side === 'left' ? 'again' : 'known'),
  })
  if (ci === undefined || !card) return null

  return (
    <StudyScreen
      label="Flashcards"
      bodyRef={bodyRef}
      head={
        <StudyProgress
          done={run.pos}
          current={run.pos + 1}
          total={total}
          noun="Card"
          onClose={onLeave}
        />
      }
      foot={
        run.revealed ? (
          <>
            <button
              type="button"
              className="study-btn study-btn--secondary study-btn--rate"
              onClick={() => onRate('again')}
            >
              <RotateCcw size={16} aria-hidden="true" className="study-rate-icon--again" />
              <span>Again</span>
            </button>
            <button
              type="button"
              className="study-btn study-btn--secondary study-btn--rate"
              onClick={() => onRate('known')}
            >
              <Check
                size={17}
                strokeWidth={2.5}
                aria-hidden="true"
                className="study-rate-icon--known"
              />
              <span>Got it</span>
            </button>
          </>
        ) : (
          <button type="button" className="study-btn study-btn--primary" onClick={onReveal}>
            Show answer
          </button>
        )
      }
    >
      <p className="sr-only" aria-live="polite">
        {run.revealed ? 'Answer shown.' : ''}
      </p>
      <div
        key={ci}
        className={run.revealed ? 'study-card study-card--revealed' : 'study-card'}
        {...swipe}
      >
        {!run.revealed && (
          <button
            type="button"
            className="study-card-reveal"
            tabIndex={-1}
            // A tap target over the whole card; the footer's Show answer is the one AT hears.
            aria-hidden="true"
            onClick={onReveal}
          />
        )}
        <div
          className="study-card-front"
          tabIndex={-1}
          ref={run.revealed || typing ? undefined : setFocusTarget}
        >
          <Markdown
            content={card.front}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        </div>
        {typing && !run.revealed && (
          <AnswerBox
            value={typed}
            onChange={onType}
            onSubmit={onReveal}
            inputRef={setFocusTarget}
          />
        )}
        {typing && run.revealed && (
          <TypedAnswerShown
            value={typed}
            comparePrompt={comparePrompt({
              deckTitle,
              deckId,
              cardIndex: ci,
              card,
              typed,
              ratings: 'pass',
            })}
          />
        )}
        {run.revealed && (
          <div className="study-card-back" tabIndex={-1} ref={setFocusTarget}>
            <Markdown
              content={card.back}
              sourceIds={sourceIds}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
            <Citations
              refs={card.citations}
              shownIn={card.back}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
          </div>
        )}
      </div>
    </StudyScreen>
  )
}

export function DeckResultsScreen({
  title,
  run,
  cards,
  bodyRef,
  setFocusTarget,
  onStart,
  onLeave,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  title: string
  run: DeckRun
  cards: Flashcard[]
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onStart: (subset?: number[]) => void
  onLeave: () => void
}) {
  const total = run.order.length
  const again = againCards(run)
  const known = run.order.filter((ci) => run.ratings[ci] === 'known').length

  return (
    <StudyScreen
      label="Flashcards"
      bodyRef={bodyRef}
      head={
        <StudyProgress done={total} current={total} total={total} noun="Card" onClose={onLeave} />
      }
      foot={
        again.length > 0 ? (
          <>
            <button type="button" className="study-btn study-btn--secondary" onClick={onLeave}>
              Done
            </button>
            <button
              type="button"
              className="study-btn study-btn--primary"
              onClick={() => onStart(again)}
            >
              Review {again.length} again
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="study-btn study-btn--secondary"
              onClick={() => onStart()}
            >
              Start over
            </button>
            <button type="button" className="study-btn study-btn--primary" onClick={onLeave}>
              Done
            </button>
          </>
        )
      }
    >
      <div className="study-score" tabIndex={-1} ref={setFocusTarget}>
        <p className="study-score-value tabular">
          {known}
          <span className="study-score-of">/{total}</span>
        </p>
        {known === total && <p className="study-score-label">You knew every card</p>}
      </div>
      {again.length > 0 && (
        <section className="study-review" aria-labelledby="study-again-title">
          <StudySectionHead
            id="study-again-title"
            title="To go over again"
            drillPrompt={deckDrillPrompt(title, cards, again)}
          />
          <ol className="study-review-list">
            {again.map((ci) => {
              const card = cards[ci]
              if (!card) return null
              const { lead, rest } = splitLead(card.front)
              return (
                <ReviewRow key={ci} summary={lead}>
                  {rest && (
                    <Markdown
                      content={rest}
                      sourceIds={NO_SOURCES}
                      activeRef={null}
                      onSelectRef={onSelectRef}
                    />
                  )}
                  <Markdown
                    content={card.back}
                    sourceIds={sourceIds}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                  <Citations
                    refs={card.citations}
                    shownIn={card.back}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                </ReviewRow>
              )
            })}
          </ol>
        </section>
      )}
    </StudyScreen>
  )
}
