import type { FsrsRating } from '@corvus/shared/artifacts'
import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'
import { useReviewFlashcard, useUndoFlashcardReview } from '../../api/artifacts.ts'
import { HttpError } from '../../api/http.ts'
import { queryErrorMessage } from '../../api/status.ts'
import {
  applyDueRating,
  type DueSession,
  dropUndoHistory,
  isFinalUndoRefusal,
  UNDO_REFUSED_MESSAGE,
  undoDueRating,
} from './dueQueue.logic.ts'

export function useFsrsRatings(
  session: DueSession | null,
  setSession: Dispatch<SetStateAction<DueSession | null>>,
) {
  const reviewMutation = useReviewFlashcard()
  const undoMutation = useUndoFlashcardReview()
  const [error, setError] = useState<string | null>(null)
  const busy = reviewMutation.isPending || undoMutation.isPending

  const rate = useCallback(
    async (rating: FsrsRating) => {
      if (!session?.revealed || busy) return
      const item = session.queue[0]
      if (!item) return
      setError(null)
      try {
        const updated = await reviewMutation.mutateAsync({
          artifactId: item.artifactId,
          cardIndex: item.cardIndex,
          rating,
        })
        setSession((s) => (s ? applyDueRating(s, rating, updated) : s))
      } catch (err) {
        setError(queryErrorMessage(err, 'Failed to save rating'))
      }
    },
    [session, busy, reviewMutation, setSession],
  )

  const undo = useCallback(async () => {
    const last = session?.lastRating
    if (!last || busy) return
    setError(null)
    try {
      await undoMutation.mutateAsync({
        artifactId: last.artifactId,
        cardIndex: last.cardIndex,
        reviewId: last.reviewId,
      })
      setSession((s) => (s?.lastRating?.reviewId === last.reviewId ? undoDueRating(s) : s))
    } catch (err) {
      if (isFinalUndoRefusal(err instanceof HttpError ? err.status : null)) {
        setSession((s) => (s?.lastRating?.reviewId === last.reviewId ? dropUndoHistory(s) : s))
        setError(UNDO_REFUSED_MESSAGE)
        return
      }
      setError(queryErrorMessage(err, 'Failed to undo rating'))
    }
  }, [session, busy, undoMutation, setSession])

  return { rate, undo, busy, error, setError }
}
