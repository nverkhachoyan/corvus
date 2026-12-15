import type { ArtifactDto, Flashcard, FsrsRating } from '@corvus/shared/artifacts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDueQueue, useSubmitAttempt } from '../../api/artifacts.ts'
import {
  type CardRating,
  clearRun,
  type DeckRun,
  loadRun,
  parseDeckRun,
  rateCurrentCard,
  readShufflePref,
  readTypeAnswersPref,
  saveRun,
  startDeckRun,
  writeShufflePref,
  writeTypeAnswersPref,
} from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { usePublishReview } from '../../state/companion.ts'
import { DeckProgress } from './DeckProgress.tsx'
import { DeckCardScreen, DeckResultsScreen } from './DeckScreens.tsx'
import {
  type DueSession,
  formatNextDue,
  isDueSessionDone,
  revealDueCard,
  startDueSession,
} from './dueQueue.logic.ts'
import { FsrsCardScreen, FsrsCompleteScreen } from './FsrsReviewScreens.tsx'
import { deckReviewContext, withTyped } from './reviewContext.logic.ts'
import {
  ArtifactDetails,
  BackButton,
  enterIsHandled,
  isStudyKey,
  OptionSwitch,
  type RefProps,
  StaleNotice,
  StudyIntro,
  StudyScreen,
  useScreenFocus,
} from './StudyChrome.tsx'
import { useTypedAnswers } from './TypedAnswer.tsx'
import { useFsrsRatings } from './useFsrsRatings.ts'

type DeckStudyProps = RefProps & {
  artifact: ArtifactDto
  cards: Flashcard[]
  onBack: () => void
  onOpenThread: (threadId: string) => void
  /** The model that made it, by its friendly name ("Opus 5.5"). */
  modelName: string
  onRegenerate: () => void
  onDelete: () => void
}

export function DeckStudy({
  artifact,
  cards,
  onBack,
  onOpenThread,
  modelName,
  onRegenerate,
  onDelete,
  sourceIds,
  activeRef,
  onSelectRef,
}: DeckStudyProps) {
  const artifactId = artifact.id
  const dueQuery = useDueQueue(artifactId)

  const [run, setRun] = useState<DeckRun | null>(() => {
    const saved = loadRun(artifactId, (value) => parseDeckRun(value, cards.length))
    return saved && !saved.done ? saved : null
  })
  const [fsrsSession, setFsrsSession] = useState<DueSession | null>(null)
  const {
    rate: rateFsrs,
    undo: undoFsrs,
    busy: ratingBusy,
    error: rateError,
    setError: setRateError,
  } = useFsrsRatings(fsrsSession, setFsrsSession)
  const [view, setView] = useState<'intro' | 'practice' | 'fsrs'>('intro')
  const [shuffle, setShuffle] = useState(() => readShufflePref('flashcards'))
  const [typing, setTyping] = useState(readTypeAnswersPref)
  const typedAnswers = useTypedAnswers()

  const dueQueue = dueQuery.data ?? null
  const dueCount = dueQueue?.dueCount ?? artifact.dueCount ?? 0
  const nextDueAt = dueQueue?.nextDueAt ?? artifact.nextDueAt ?? null

  const activeFsrsItem =
    view === 'fsrs' && fsrsSession && !isDueSessionDone(fsrsSession)
      ? (fsrsSession.queue[0] ?? null)
      : null

  const screenKey =
    view === 'fsrs' && fsrsSession
      ? isDueSessionDone(fsrsSession)
        ? 'fsrs:done'
        : activeFsrsItem
          ? `fsrs:${activeFsrsItem.cardIndex}:${activeFsrsItem.schedule.reps}:${fsrsSession.revealed ? 'back' : 'front'}`
          : 'intro'
      : view === 'practice' && run
        ? run.done
          ? 'done'
          : `card:${run.pos}:${run.order[run.pos]}:${run.revealed ? 'back' : 'front'}`
        : 'intro'

  const practiceCard = view === 'practice' && run && !run.done ? run.order[run.pos] : undefined
  const typedKey = activeFsrsItem
    ? `fsrs:${activeFsrsItem.cardIndex}:${activeFsrsItem.schedule.reps}`
    : practiceCard !== undefined
      ? `card:${practiceCard}`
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
    withTyped(
      view === 'fsrs' && fsrsSession && activeFsrsItem
        ? { artifactId, item: activeFsrsItem.cardIndex, revealed: fsrsSession.revealed }
        : deckReviewContext(artifactId, run, view === 'practice'),
      typing ? typed : '',
    ),
  )

  // A pass in progress survives reloads; a finished one is not resumed.
  useEffect(() => {
    if (run && !run.done) saveRun(artifactId, run)
    else clearRun(artifactId)
  }, [artifactId, run])

  // A finished pass through the whole deck is kept, so the cover and Library can say how it
  // went; "Review N again" rounds are practice and are not.
  const { mutate: submitAttempt } = useSubmitAttempt(artifactId)
  const savedRun = useRef<DeckRun | null>(null)
  useEffect(() => {
    if (!run?.done || run.order.length !== cards.length || savedRun.current === run) return
    savedRun.current = run
    submitAttempt({ answers: deckAnswers(run) })
  }, [run, cards.length, submitAttempt])

  const resetTyped = typedAnswers.reset
  const startPractice = useCallback(
    (subset?: number[]) => {
      resetTyped()
      setRun(startDeckRun(cards.length, subset ? { subset, shuffle } : { shuffle }))
      setView('practice')
    },
    [cards.length, shuffle, resetTyped],
  )

  const startFsrs = useCallback(() => {
    if (!dueQueue || dueQueue.items.length === 0) return
    setRateError(null)
    resetTyped()
    setFsrsSession(startDueSession(dueQueue.items))
    setView('fsrs')
  }, [dueQueue, setRateError, resetTyped])

  const leavePractice = useCallback(() => {
    setRun((r) => (r?.done ? null : r))
    setView('intro')
  }, [])

  const leaveFsrs = useCallback(() => {
    setFsrsSession(null)
    setRateError(null)
    setView('intro')
    void dueQuery.refetch()
  }, [dueQuery, setRateError])

  const reveal = useCallback(() => {
    setRun((r) => (r && !r.revealed && !r.done ? { ...r, revealed: true } : r))
  }, [])

  const rate = useCallback((rating: CardRating) => {
    setRun((r) => (r?.revealed ? rateCurrentCard(r, rating) : r))
  }, [])

  const revealFsrs = useCallback(() => {
    setFsrsSession((s) => (s ? revealDueCard(s) : s))
  }, [])

  const step = useCallback((delta: number) => {
    setRun((r) => {
      if (!r || r.done) return r
      const pos = Math.min(r.order.length - 1, Math.max(0, r.pos + delta))
      if (pos === r.pos) return r
      return { ...r, pos, revealed: false }
    })
  }, [])

  // Keyboard: Space/Enter shows answer; 1/2 in practice, 1-4 in FSRS due review, ←/→ in practice.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.repeat || !isStudyKey(event.target)) return
      const ownKey = !enterIsHandled(event.target)

      if (view === 'intro') {
        if (event.key === 'Enter' && ownKey) {
          event.preventDefault()
          if (run) setView('practice')
          else if (dueQueue && dueQueue.items.length > 0) startFsrs()
          else startPractice()
        }
        return
      }

      if (view === 'fsrs') {
        if ((event.key === 'z' || event.key === 'Z') && fsrsSession?.lastRating) {
          event.preventDefault()
          void undoFsrs()
          return
        }
        if (!fsrsSession || isDueSessionDone(fsrsSession)) return
        if ((event.key === ' ' || event.key === 'Enter') && ownKey && !fsrsSession.revealed) {
          event.preventDefault()
          revealFsrs()
        } else if (fsrsSession.revealed && !ratingBusy) {
          const keyMap: Record<string, FsrsRating> = {
            '1': 'again',
            '2': 'hard',
            '3': 'good',
            '4': 'easy',
          }
          const chosen = keyMap[event.key]
          if (chosen) {
            event.preventDefault()
            void rateFsrs(chosen)
          }
        }
        return
      }

      if (!run || run.done) return
      if ((event.key === ' ' || event.key === 'Enter') && ownKey && !run.revealed) {
        event.preventDefault()
        reveal()
      } else if (event.key === '1' && run.revealed) {
        event.preventDefault()
        rate('again')
      } else if (event.key === '2' && run.revealed) {
        event.preventDefault()
        rate('known')
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        step(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        step(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    view,
    run,
    fsrsSession,
    dueQueue,
    startPractice,
    startFsrs,
    reveal,
    rate,
    revealFsrs,
    rateFsrs,
    undoFsrs,
    ratingBusy,
    step,
  ])

  const refProps = { sourceIds, activeRef, onSelectRef }

  if (view === 'fsrs' && fsrsSession) {
    if (isDueSessionDone(fsrsSession)) {
      return (
        <FsrsCompleteScreen
          session={fsrsSession}
          nextDueAt={nextDueAt}
          bodyRef={bodyRef}
          setFocusTarget={setFocusTarget}
          undoing={ratingBusy}
          undoError={rateError}
          onUndo={() => void undoFsrs()}
          onDone={leaveFsrs}
          {...refProps}
        />
      )
    }
    return (
      <FsrsCardScreen
        session={fsrsSession}
        submitting={ratingBusy}
        error={rateError}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onReveal={revealFsrs}
        onRate={(r) => void rateFsrs(r)}
        onUndo={() => void undoFsrs()}
        onLeave={leaveFsrs}
        typing={typing}
        typed={typed}
        onType={onType}
        {...refProps}
      />
    )
  }

  if (view === 'practice' && run) {
    if (run.done) {
      return (
        <DeckResultsScreen
          title={artifact.title}
          run={run}
          cards={cards}
          bodyRef={bodyRef}
          setFocusTarget={setFocusTarget}
          onStart={startPractice}
          onLeave={leavePractice}
          {...refProps}
        />
      )
    }
    return (
      <DeckCardScreen
        deckId={artifactId}
        deckTitle={artifact.title}
        run={run}
        cards={cards}
        typing={typing}
        typed={typed}
        onType={onType}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onReveal={reveal}
        onRate={rate}
        onLeave={leavePractice}
        {...refProps}
      />
    )
  }

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
  const currentRevision = artifact.revision ?? 1
  const lastAttempt = artifact.attempts[0] ?? null
  const nextDueLabel = formatNextDue(nextDueAt)
  const canStartFsrs = (dueQueue?.items.length ?? 0) > 0

  const metaParts: string[] = []
  if (run) {
    metaParts.push(`You stopped at card ${run.pos + 1} of ${run.order.length}`)
  } else {
    if (dueCount > 0) {
      metaParts.push(`${dueCount} due today`)
    } else if (dueQueue && dueQueue.totalCards > 0) {
      metaParts.push(nextDueLabel ? `All caught up · next ${nextDueLabel}` : 'All caught up')
    }
    if (lastAttempt) {
      const attemptTotal = lastAttempt.answers.length || cards.length
      metaParts.push(
        `Knew ${Math.round(lastAttempt.score * attemptTotal)}/${attemptTotal} · ${formatRelativeTime(lastAttempt.createdAt)}`,
      )
    }
  }

  return (
    <StudyScreen
      label="Flashcards"
      bodyRef={bodyRef}
      head={<BackButton onBack={onBack} />}
      foot={
        run ? (
          <>
            <button
              type="button"
              className="study-btn study-btn--secondary"
              onClick={() => startPractice()}
            >
              Start over
            </button>
            <button
              type="button"
              className="study-btn study-btn--primary"
              onClick={() => setView('practice')}
            >
              Resume
            </button>
          </>
        ) : canStartFsrs ? (
          <>
            <button
              type="button"
              className="study-btn study-btn--secondary"
              onClick={() => startPractice()}
            >
              Practice all
            </button>
            <button type="button" className="study-btn study-btn--primary" onClick={startFsrs}>
              Review {dueCount} due
            </button>
          </>
        ) : (
          <button
            type="button"
            className="study-btn study-btn--primary"
            onClick={() => startPractice()}
          >
            Practice all
          </button>
        )
      }
    >
      <StudyIntro
        kicker={`Flashcards · ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`}
        title={artifact.title}
        meta={metaParts.length > 0 ? metaParts.join(' · ') : null}
        titleRef={setFocusTarget}
      >
        {staleFiles > 0 && (
          <StaleNotice count={staleFiles} noun="deck" onRegenerate={onRegenerate} />
        )}
        <DeckProgress artifactId={artifactId} />
        <div className="study-options">
          <OptionSwitch
            label="Shuffle cards"
            checked={shuffle}
            onChange={(next) => {
              setShuffle(next)
              writeShufflePref('flashcards', next)
            }}
          />
          <OptionSwitch
            label="Type answers"
            checked={typing}
            onChange={(next) => {
              setTyping(next)
              writeTypeAnswersPref(next)
            }}
          />
        </div>
        <ArtifactDetails
          artifact={artifact}
          onOpenThread={onOpenThread}
          modelName={modelName}
          onDelete={onDelete}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        >
          {artifact.attempts.length > 0 && (
            <div className="study-fact">
              <dt>Passes</dt>
              <dd className="study-fact-list">
                {artifact.attempts.slice(0, 8).map((attempt) => {
                  const total = attempt.answers.length || cards.length
                  const isCurrent = (attempt.revision ?? 1) === currentRevision
                  return (
                    <span
                      key={attempt.id}
                      className={
                        isCurrent
                          ? 'study-attempt study-attempt--static'
                          : 'study-attempt study-attempt--prior'
                      }
                    >
                      <span className="tabular">
                        {Math.round(attempt.score * total)}/{total}
                      </span>
                      <span className="study-attempt-age">
                        {formatRelativeTime(attempt.createdAt)}
                        {!isCurrent && ' · prior version'}
                      </span>
                    </span>
                  )
                })}
              </dd>
            </div>
          )}
        </ArtifactDetails>
      </StudyIntro>
    </StudyScreen>
  )
}

/** A pass as an attempt: 1 for a card you knew, 0 for one to go over again, null if skipped. */
function deckAnswers(run: DeckRun): (number | null)[] {
  return run.ratings.map((r) => (r === 'known' ? 1 : r === 'again' ? 0 : null))
}
