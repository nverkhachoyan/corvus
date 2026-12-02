import type { ArtifactDto, Flashcard } from '@corvus/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSubmitAttempt } from '../../api/artifacts.ts'
import {
  type CardRating,
  clearRun,
  type DeckRun,
  loadRun,
  parseDeckRun,
  rateCurrentCard,
  readShufflePref,
  saveRun,
  startDeckRun,
  writeShufflePref,
} from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { usePublishReview } from '../../state/companion.ts'
import { DeckCardScreen, DeckResultsScreen } from './DeckScreens.tsx'
import { deckReviewContext } from './reviewContext.logic.ts'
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
  const [run, setRun] = useState<DeckRun | null>(() => {
    const saved = loadRun(artifactId, (value) => parseDeckRun(value, cards.length))
    return saved && !saved.done ? saved : null
  })
  const [view, setView] = useState<'intro' | 'run'>('intro')
  const [shuffle, setShuffle] = useState(() => readShufflePref('flashcards'))

  const screenKey =
    view === 'run' && run
      ? run.done
        ? 'done'
        : `card:${run.pos}:${run.order[run.pos]}:${run.revealed ? 'back' : 'front'}`
      : 'intro'
  const { bodyRef, setFocusTarget } = useScreenFocus(screenKey)
  usePublishReview(deckReviewContext(artifactId, run, view === 'run'))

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

  const show = useCallback((next: 'intro' | 'run') => setView(next), [])

  const start = useCallback(
    (subset?: number[]) => {
      setRun(startDeckRun(cards.length, subset ? { subset, shuffle } : { shuffle }))
      show('run')
    },
    [cards.length, shuffle, show],
  )

  const leave = useCallback(() => {
    setRun((r) => (r?.done ? null : r))
    show('intro')
  }, [show])

  const reveal = useCallback(() => {
    setRun((r) => (r && !r.revealed && !r.done ? { ...r, revealed: true } : r))
  }, [])

  const rate = useCallback((rating: CardRating) => {
    setRun((r) => (r?.revealed ? rateCurrentCard(r, rating) : r))
  }, [])

  const step = useCallback((delta: number) => {
    setRun((r) => {
      if (!r || r.done) return r
      const pos = Math.min(r.order.length - 1, Math.max(0, r.pos + delta))
      if (pos === r.pos) return r
      return { ...r, pos, revealed: false }
    })
  }, [])

  // Keyboard: Space or Enter shows the answer, 1 again, 2 got it, ←/→ move.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.repeat || !isStudyKey(event.target)) return
      const ownKey = !enterIsHandled(event.target)

      if (view === 'intro') {
        if (event.key === 'Enter' && ownKey) {
          event.preventDefault()
          if (run) show('run')
          else start()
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
  }, [view, run, show, start, reveal, rate, step])

  const refProps = { sourceIds, activeRef, onSelectRef }

  if (view === 'run' && run) {
    if (run.done) {
      return (
        <DeckResultsScreen
          run={run}
          cards={cards}
          bodyRef={bodyRef}
          setFocusTarget={setFocusTarget}
          onStart={start}
          onLeave={leave}
          {...refProps}
        />
      )
    }
    return (
      <DeckCardScreen
        run={run}
        cards={cards}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onReveal={reveal}
        onRate={rate}
        onLeave={leave}
        {...refProps}
      />
    )
  }

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
  const lastAttempt = artifact.attempts[0] ?? null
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
              onClick={() => start()}
            >
              Start over
            </button>
            <button
              type="button"
              className="study-btn study-btn--primary"
              onClick={() => show('run')}
            >
              Resume
            </button>
          </>
        ) : (
          <button type="button" className="study-btn study-btn--primary" onClick={() => start()}>
            Start
          </button>
        )
      }
    >
      <StudyIntro
        kicker={`Flashcards · ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`}
        title={artifact.title}
        meta={
          run
            ? `You stopped at card ${run.pos + 1} of ${run.order.length}`
            : lastAttempt
              ? `Knew ${Math.round(lastAttempt.score * cards.length)}/${cards.length} · ${formatRelativeTime(lastAttempt.createdAt)}`
              : null
        }
        titleRef={setFocusTarget}
      >
        {staleFiles > 0 && (
          <StaleNotice count={staleFiles} noun="deck" onRegenerate={onRegenerate} />
        )}
        <div className="study-options">
          <OptionSwitch
            label="Shuffle cards"
            checked={shuffle}
            onChange={(next) => {
              setShuffle(next)
              writeShufflePref('flashcards', next)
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
        />
      </StudyIntro>
    </StudyScreen>
  )
}

/** A pass as an attempt: 1 for a card you knew, 0 for one to go over again, null if skipped. */
function deckAnswers(run: DeckRun): (number | null)[] {
  return run.ratings.map((r) => (r === 'known' ? 1 : r === 'again' ? 0 : null))
}
