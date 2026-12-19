import { useOpenRef } from '../reader/useOpenRef.ts'
import './study-screens.css'
import type { FsrsRating } from '@corvus/shared/artifacts'
import type { DueRecallDto, DueTermDto } from '@corvus/shared/books'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDueQueue } from '../../api/artifacts.ts'
import { useDueRecalls, useDueTerms, useReadingPlans } from '../../api/books.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { readTypeAnswersPref, writeTypeAnswersPref } from '../../lib/study.ts'
import { usePublishReview } from '../../state/companion.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { leaveReview } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { plansToReadToday } from '../reader/readingPlan.logic.ts'
import { drillLabel } from '../reader/termsPanel.logic.ts'
import { DueRecallList, openDueRecall } from './DueRecalls.tsx'
import { DueTermList, drillDueTerms } from './DueTerms.tsx'
import {
  type DueSession,
  formatNextDue,
  isDueSessionDone,
  revealDueCard,
  startDueSession,
} from './dueQueue.logic.ts'
import { sectionsToRecallTitle, termsToRevisitTitle } from './dueRecalls.logic.ts'
import { FsrsCardScreen, FsrsCompleteScreen } from './FsrsReviewScreens.tsx'
import { openPlanSection, ReadingTodayList } from './ReadingToday.tsx'
import { withTyped } from './reviewContext.logic.ts'
import { StudyActivity } from './StudyActivity.tsx'
import { StudyButton } from './StudyButton.tsx'
import {
  BackButton,
  enterIsHandled,
  isStudyKey,
  OptionSwitch,
  StudyIntro,
  StudyScreen,
  useScreenFocus,
} from './StudyChrome.tsx'
import { useTypedAnswers } from './TypedAnswer.tsx'
import { useFsrsRatings } from './useFsrsRatings.ts'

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

const NO_RECALLS: readonly DueRecallDto[] = []
const NO_TERMS: readonly DueTermDto[] = []

/** Daily spaced-repetition queue across all flashcard decks in the current notebook. */
export function DueQueueStudy() {
  const statusQuery = useStatus()
  const dueQuery = useDueQueue()
  const recallsQuery = useDueRecalls()
  const recalls = recallsQuery.data?.items ?? NO_RECALLS
  const terms = useDueTerms().data?.items ?? NO_TERMS
  const termIds = terms.map((t) => t.id).join(' ')
  const [askedFor, setAskedFor] = useState<string | null>(null)
  // A new set of due terms (the drill recorded, or more fell due) can be drilled again.
  const termsAsked = askedFor === termIds
  const drillTerms = useCallback(() => {
    if (terms.length === 0) return
    setAskedFor(terms.map((t) => t.id).join(' '))
    drillDueTerms(terms)
  }, [terms])
  const plansData = useReadingPlans().data
  const reading = useMemo(() => plansToReadToday(plansData ?? []), [plansData])
  const readingList = reading.length > 0 ? <ReadingTodayList plans={reading} /> : null

  const activeRef = useLayoutStore((s) => s.fileRef)
  const onSelectRef = useOpenRef()

  const sources = statusQuery.data?.sources ?? []
  const sourceIds = useMemo(() => sources.map((s) => s.id), [sources])

  const [session, setSession] = useState<DueSession | null>(null)
  const [typing, setTyping] = useState(readTypeAnswersPref)
  const typedAnswers = useTypedAnswers()
  const {
    rate,
    undo,
    busy: ratingBusy,
    error: rateError,
    setError: setRateError,
  } = useFsrsRatings(session, setSession)

  const currentItem = session && !isDueSessionDone(session) ? (session.queue[0] ?? null) : null
  const screenKey = session
    ? isDueSessionDone(session)
      ? 'done'
      : currentItem
        ? `card:${currentItem.artifactId}:${currentItem.cardIndex}:${currentItem.schedule.reps}:${session.revealed ? 'back' : 'front'}`
        : 'intro'
    : 'intro'

  const typedKey = currentItem
    ? `${currentItem.artifactId}:${currentItem.cardIndex}:${currentItem.schedule.reps}`
    : null
  const typed = (typedKey && typedAnswers.typed[typedKey]) || ''
  const setTypedAnswer = typedAnswers.set
  const onType = useCallback(
    (text: string) => {
      if (typedKey) setTypedAnswer(typedKey, text)
    },
    [typedKey, setTypedAnswer],
  )

  const { bodyRef, setFocusTarget } = useScreenFocus(screenKey)

  usePublishReview(
    currentItem && session
      ? withTyped(
          {
            artifactId: currentItem.artifactId,
            item: currentItem.cardIndex,
            revealed: session.revealed,
          },
          typing ? typed : '',
        )
      : null,
  )

  const dueQueue = dueQuery.data ?? null

  const resetTyped = typedAnswers.reset
  const start = useCallback(() => {
    if (!dueQueue || dueQueue.items.length === 0) return
    setRateError(null)
    resetTyped()
    setSession(startDueSession(dueQueue.items))
  }, [dueQueue, setRateError, resetTyped])

  const leave = useCallback(() => {
    setSession(null)
    setRateError(null)
    void dueQuery.refetch()
  }, [dueQuery, setRateError])

  const reveal = useCallback(() => {
    setSession((s) => (s ? revealDueCard(s) : s))
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.repeat || !isStudyKey(event.target)) return
      const ownKey = !enterIsHandled(event.target)

      if (!session) {
        if (event.key !== 'Enter' || !ownKey || !dueQueue) return
        const firstRecall = recalls[0]
        const firstReading = reading[0]
        if (dueQueue.items.length > 0) {
          event.preventDefault()
          start()
        } else if (firstRecall) {
          event.preventDefault()
          openDueRecall(firstRecall)
        } else if (terms.length > 0 && !termsAsked) {
          event.preventDefault()
          drillTerms()
        } else if (firstReading) {
          event.preventDefault()
          openPlanSection(firstReading)
        }
        return
      }
      if ((event.key === 'z' || event.key === 'Z') && session.lastRating) {
        event.preventDefault()
        void undo()
        return
      }
      if (isDueSessionDone(session)) return

      if ((event.key === ' ' || event.key === 'Enter') && ownKey && !session.revealed) {
        event.preventDefault()
        reveal()
      } else if (session.revealed && !ratingBusy) {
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
  }, [
    session,
    dueQueue,
    recalls,
    reading,
    terms,
    termsAsked,
    drillTerms,
    start,
    reveal,
    rate,
    undo,
    ratingBusy,
  ])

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
          showDeckTitle
          nextDueAt={dueQueue.nextDueAt}
          bodyRef={bodyRef}
          setFocusTarget={setFocusTarget}
          undoing={ratingBusy}
          undoError={rateError}
          onUndo={() => void undo()}
          onDone={leave}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
          after={
            <>
              {recalls.length > 0 && (
                <DueRecallList items={recalls} title="Next: sections to recall" />
              )}
              {terms.length > 0 && (
                <DueTermList
                  items={terms}
                  title="Next: terms to revisit"
                  asked={termsAsked}
                  onDrill={drillTerms}
                />
              )}
              {readingList}
              <StudyActivity />
            </>
          }
        />
      )
    }
    return (
      <FsrsCardScreen
        session={session}
        showDeckTitle
        submitting={ratingBusy}
        error={rateError}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onReveal={reveal}
        onRate={(r) => void rate(r)}
        onUndo={() => void undo()}
        onLeave={leave}
        typing={typing}
        typed={typed}
        onType={onType}
        sourceIds={sourceIds}
        activeRef={activeRef}
        onSelectRef={onSelectRef}
      />
    )
  }

  const nextLabel = formatNextDue(dueQueue.nextDueAt)
  const deckCount = new Set(dueQueue.items.map((item) => item.artifactId)).size
  const firstRecall = recalls[0]
  const firstReading = reading[0]
  const recallList =
    recalls.length > 0 ? (
      <DueRecallList
        items={recalls}
        title={dueQueue.dueCount > 0 ? 'Sections to recall' : 'Write each from memory'}
      />
    ) : null
  const termsLead = dueQueue.dueCount > 0 || recalls.length > 0
  const termList =
    terms.length > 0 ? (
      <DueTermList
        items={terms}
        title={termsLead ? 'Terms to revisit' : 'Name each from its meaning'}
        asked={termsAsked}
        {...(termsLead ? { onDrill: drillTerms } : {})}
      />
    ) : null

  return (
    <StudyScreen
      label="Daily review"
      bodyRef={bodyRef}
      head={<BackButton onBack={leaveReview} />}
      foot={
        dueQueue.dueCount > 0 ? (
          <StudyButton tone="primary" onClick={start}>
            Start daily review
          </StudyButton>
        ) : firstRecall ? (
          <StudyButton tone="primary" onClick={() => openDueRecall(firstRecall)}>
            Start recalling
          </StudyButton>
        ) : terms.length > 0 ? (
          <StudyButton tone="primary" disabled={termsAsked} onClick={drillTerms}>
            {termsAsked ? 'Asked in chat' : drillLabel(terms.length)}
          </StudyButton>
        ) : firstReading ? (
          <StudyButton tone="primary" onClick={() => openPlanSection(firstReading)}>
            Start reading
          </StudyButton>
        ) : (
          <StudyButton tone="secondary" onClick={leaveReview}>
            Back
          </StudyButton>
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
            : recalls.length > 0
              ? sectionsToRecallTitle(recalls.length)
              : terms.length > 0
                ? termsToRevisitTitle(terms.length)
                : reading.length > 0
                  ? 'Nothing to review'
                  : 'All caught up'
        }
        meta={
          dueQueue.dueCount > 0
            ? describeQueueBreakdown(
                dueQueue.newCount,
                dueQueue.learningCount,
                dueQueue.reviewCount,
              )
            : recalls.length > 0 || terms.length > 0
              ? dueQueue.totalCards === 0
                ? null
                : nextLabel
                  ? `No cards due. Next card review ${nextLabel}.`
                  : 'No cards due.'
              : dueQueue.totalCards === 0
                ? 'Generate a flashcard deck in this notebook to start spaced repetition.'
                : nextLabel
                  ? `Next review ${nextLabel}`
                  : 'No cards due right now.'
        }
        titleRef={setFocusTarget}
      >
        {dueQueue.dueCount > 0 && (
          <div className="study-options">
            <OptionSwitch
              label="Type answers"
              checked={typing}
              onChange={(next) => {
                setTyping(next)
                writeTypeAnswersPref(next)
              }}
            />
          </div>
        )}
        {recallList}
        {termList}
        {readingList}
        <StudyActivity />
      </StudyIntro>
    </StudyScreen>
  )
}
