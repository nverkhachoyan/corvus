import './passage-cards.css'
import type { FsrsRating, PassageCardDto } from '@corvus/shared/artifacts'
import { ChevronRight, Layers } from 'lucide-react'
import { useId, useState } from 'react'
import { useReviewFlashcard } from '../../api/artifacts.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { formatNextDue } from '../review/dueQueue.logic.ts'
import { canRate, cardKey, passageCardStatus, passageCardsLabel } from './passageCards.logic.ts'

const RATINGS: readonly { rating: FsrsRating; label: string }[] = [
  { rating: 'again', label: 'Again' },
  { rating: 'hard', label: 'Hard' },
  { rating: 'good', label: 'Good' },
  { rating: 'easy', label: 'Easy' },
]

function PassageCard({
  card,
  sourceIds,
  onCite,
}: {
  card: PassageCardDto
  sourceIds: readonly string[]
  onCite: (ref: string) => void
}) {
  const [revealed, setRevealed] = useState(false)
  const [rated, setRated] = useState<{ label: string; dueAt: string } | null>(null)
  const review = useReviewFlashcard()

  async function rate(rating: FsrsRating, label: string): Promise<void> {
    try {
      const result = await review.mutateAsync({
        artifactId: card.deckId,
        cardIndex: card.cardIndex,
        rating,
      })
      setRated({ label, dueAt: result.schedule.dueAt })
    } catch {
      // The mutation's error shows under the buttons.
    }
  }

  return (
    <li className="passage-card">
      <div className="passage-card-meta">
        <span className="passage-card-deck">{card.deckTitle}</span>
        <span className="passage-card-status" data-due={canRate(card) ? 'true' : undefined}>
          {rated ? `Rated ${rated.label}` : passageCardStatus(card)}
        </span>
      </div>
      <div className="passage-card-front">
        <Markdown
          content={card.front}
          sourceIds={sourceIds}
          activeRef={null}
          onSelectRef={onCite}
        />
      </div>
      {revealed ? (
        <>
          <div className="passage-card-back">
            <Markdown
              content={card.back}
              sourceIds={sourceIds}
              activeRef={null}
              onSelectRef={onCite}
            />
          </div>
          {rated ? (
            <p className="passage-card-next">Next review {formatNextDue(rated.dueAt) ?? 'soon'}.</p>
          ) : (
            canRate(card) && (
              <fieldset className="passage-card-rates" aria-label="Rate recall">
                {RATINGS.map(({ rating, label }) => (
                  <button
                    key={rating}
                    type="button"
                    className="passage-card-btn"
                    data-rating={rating}
                    disabled={review.isPending}
                    onClick={() => void rate(rating, label)}
                  >
                    {label}
                  </button>
                ))}
              </fieldset>
            )
          )}
          {review.error && (
            <p className="passage-card-error" role="alert">
              {queryErrorMessage(review.error, 'Couldn’t save the rating')}
            </p>
          )}
        </>
      ) : (
        <button type="button" className="passage-card-btn" onClick={() => setRevealed(true)}>
          Show answer
        </button>
      )}
    </li>
  )
}

/** The cards that cite a paragraph, folded under it until the learner opens them to self-test. */
export function PassageCards({
  cards,
  onCite,
}: {
  cards: readonly PassageCardDto[]
  onCite: (ref: string) => void
}) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const sources = useStatus().data?.sources
  const sourceIds = sources?.map((s) => s.id) ?? []
  if (cards.length === 0) return null
  return (
    <div className="passage-cards" data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="passage-cards-row"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight size={14} aria-hidden="true" className="passage-cards-chevron" />
        <Layers size={14} aria-hidden="true" />
        <span>{passageCardsLabel(cards)}</span>
      </button>
      {open && (
        <ol className="passage-card-list" id={listId} aria-label="Cards on this passage">
          {cards.map((card) => (
            <PassageCard key={cardKey(card)} card={card} sourceIds={sourceIds} onCite={onCite} />
          ))}
        </ol>
      )}
    </div>
  )
}
