import { useOpenRef } from '../reader/useOpenRef.ts'
import './study-screens.css'
import type { FsrsRating } from '@corvus/shared/artifacts'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDueQueue, useReviewFlashcard } from '../../api/artifacts.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { usePublishReview } from '../../state/companion.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { leaveReview } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  applyDueRating,
  type DueSession,
  formatNextDue,
  isDueSessionDone,
  revealDueCard,
  startDueSession,
} from './dueQueue.logic.ts'
import { FsrsCardScreen, FsrsCompleteScreen } from './FsrsReviewScreens.tsx'
import {
  BackButton,
  enterIsHandled,
  isStudyKey,
  StudyIntro,
  StudyScreen,
  useScreenFocus,
} from './StudyChrome.tsx'

function describeQueueBreakdown(
  newCount: number,
  learningCount: number,
  reviewCount: number,
): string {
  const parts = [
    learningCount > 0 ? `${learningCount} learning` : null,
    reviewCount > 0 ? `${reviewCount} to review` : null,
    newCount > 0 ? `${newCount} new` : null,
  ].filter((p): p is string => p !== null)
  return parts.join(' · ')
}

/** Daily spaced-repetition queue across all flashcard decks in the current notebook. */
export function DueQueueStudy() {
  const statusQuery = useStatus()
  const dueQuery = useDueQueue()
  const reviewMutation = useReviewFlashcard()

  const activeRef = useLayoutStore((s) => s.fileRef)
  const onSelectRef = useOpenRef()

  const sources = statusQuery.data?.sources ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const [session, setSession] = useState<DueSession | null>(null)
  const [rateError, setRateError] = useState<string | null>(null)

  const currentItem = session && !isDueSessionDone(session) ? (session.queue[0] ?? null) : null
  const screenKey = session
    ? isDueSessionDone(session)
      ? 'done'
      : currentItem
        ? `card:${currentItem.artifactId}:${currentItem.cardIndex}:${currentItem.schedule.reps}:${session.revealed ? 'back' : 'front'}`
        : 'intro'
    : 'intro'

  const { bodyRef, setFocusTarget } = useScreenFocus(screenKey)

  usePublishReview(
    currentItem && session
      ? {
          artifactId: currentItem.artifactId,
          item: currentItem.cardIndex,
          revealed: session.revealed,
        }
      : null,
  )

  const dueQueue = dueQuery.data ?? null

  const start = useCallback(() => {
    if (!dueQueue || dueQueue.items.length === 0) return
    setRateError(null)
    setSession(startDueSession(dueQueue.items))
  }, [dueQueue])

  const leave = useCallback(() => {
    setSession(null)
    setRateError(null)
    void dueQuery.refetch()
  }, [dueQuery])

  const reveal = useCallback(() => {
    setSession((s) => (s ? revealDueCard(s) : s))
  }, [])

  const rate = useCallback(
    async (rating: FsrsRating) => {
      if (!session?.revealed || reviewMutation.isPending) return
      const item = session.queue[0]
      if (!item) return
      setRateError(null)
      try {
        const updated = await reviewMutation.mutateAsync({
          artifactId: item.artifactId,
          cardIndex: item.cardIndex,
          rating,
        })
        setSession((s) => (s ? applyDueRating(s, rating, updated) : s))
      } catch (err) {
        setRateError(queryErrorMessage(err, 'Failed to save rating'))
      }
    },
    [session, reviewMutation],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.repeat || !isStudyKey(event.target)) return
      const ownKey = !enterIsHandled(event.target)

      if (!session) {
        if (event.key === 'Enter' && ownKey && dueQueue && dueQueue.items.length > 0) {
          event.preventDefault()
          start()
        }
        return
      }
      if (isDueSessionDone(session)) return

      if ((event.key === ' ' || event.key === 'Enter') && ownKey && !session.revealed) {
        event.preventDefault()
        reveal()
      } else if (session.revealed && !reviewMutation.isPending) {
        const keyMap: Record<string, FsrsRating> = {
          '1': 'again',
          '2': 'hard',
          '3': 'good',
          '4': 'easy',
        }
        const chosen = keyMap[event.key]
        if (chosen) {
          event.preventDefault()
          void rate(chosen)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [session, dueQueue, start, reveal, rate, reviewMutation.isPending])

  const error = dueQuery.error
    ? queryErrorMessage(dueQuery.error, 'Failed to load due queue')
    : null

  if (error) {
    return (
      <StudyScreen label="Daily review" head={<BackButton onBack={leaveReview} />}>
        <StateLine error onRetry={() => void dueQuery.refetch()}>
          {error}
        </StateLine>
      </StudyScreen>
    )
  }

  if (!dueQueue) {
    return (
      <section className="study" aria-label="Daily review">
        <StateLine className="study-state">Loading…</StateLine>
      </section>
    )
  }

  if (session) {
    if (isDueSessionDone(session)) {
      return (
        <FsrsCompleteScreen
          session={session}
          nextDueAt={dueQueue.nextDueAt}
          bodyRef={bodyRef}
          setFocusTarget={setFocusTarget}
          onDone={leave}
        />
      )
    }
    return (
      <FsrsCardScreen
        session={session}
        showDeckTitle
        submitting={reviewMutation.isPending}
        error={rateError}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onReveal={reveal}
        onRate={(r) => void rate(r)}
        onLeave={leave}
        sourceIds={sourceIds}
        activeRef={activeRef}
        onSelectRef={onSelectRef}
      />
    )
  }

  const nextLabel = formatNextDue(dueQueue.nextDueAt)
  const deckCount = new Set(dueQueue.items.map((item) => item.artifactId)).size

  return (
    <StudyScreen
      label="Daily review"
      bodyRef={bodyRef}
      head={<BackButton onBack={leaveReview} />}
      foot={
        dueQueue.dueCount > 0 ? (
          <button type="button" className="study-btn study-btn--primary" onClick={start}>
            Start daily review
          </button>
        ) : (
          <button type="button" className="study-btn study-btn--secondary" onClick={leaveReview}>
            Back
          </button>
        )
      }
    >
      <StudyIntro
        kicker={
          dueQueue.dueCount > 0
            ? `Daily review · ${deckCount} ${deckCount === 1 ? 'deck' : 'decks'}`
            : 'Daily review'
        }
        title={
          dueQueue.dueCount > 0
            ? `${dueQueue.dueCount} ${dueQueue.dueCount === 1 ? 'card' : 'cards'} due`
            : 'All caught up'
        }
        meta={
          dueQueue.dueCount > 0
            ? describeQueueBreakdown(
                dueQueue.newCount,
                dueQueue.learningCount,
                dueQueue.reviewCount,
              )
            : dueQueue.totalCards === 0
              ? 'Generate a flashcard deck in this notebook to start spaced repetition.'
              : nextLabel
                ? `Next review ${nextLabel}`
                : 'No cards due right now.'
        }
        titleRef={setFocusTarget}
      />
    </StudyScreen>
  )
}
