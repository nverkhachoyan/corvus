import type { ArtifactDto, Flashcard } from '@corvus/shared'
import { Check, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Markdown } from '../../components/Markdown.tsx'
import {
  againCards,
  type CardRating,
  clearRun,
  type DeckRun,
  loadRun,
  parseDeckRun,
  rateCurrentCard,
  readShufflePref,
  saveRun,
  splitLead,
  startDeckRun,
  writeShufflePref,
} from '../../lib/study.ts'
import {
  ArtifactDetails,
  BackButton,
  Citations,
  enterIsHandled,
  isStudyKey,
  OptionSwitch,
  type RefProps,
  ReviewRow,
  StaleNotice,
  StudyIntro,
  StudyProgress,
  StudyScreen,
  useScreenFocus,
} from './StudyChrome.tsx'

const NO_SOURCES: readonly string[] = []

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

  // A pass in progress survives reloads; a finished one is not resumed.
  useEffect(() => {
    if (run && !run.done) saveRun(artifactId, run)
    else clearRun(artifactId)
  }, [artifactId, run])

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

  if (view === 'run' && run) {
    const total = run.order.length
    if (run.done) {
      const again = againCards(run)
      const known = run.order.filter((ci) => run.ratings[ci] === 'known').length
      return (
        <StudyScreen
          label="Flashcards"
          bodyRef={bodyRef}
          head={
            <StudyProgress done={total} current={total} total={total} noun="Card" onClose={leave} />
          }
          foot={
            again.length > 0 ? (
              <>
                <button type="button" className="study-btn study-btn--secondary" onClick={leave}>
                  Done
                </button>
                <button
                  type="button"
                  className="study-btn study-btn--primary"
                  onClick={() => start(again)}
                >
                  Review {again.length} again
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="study-btn study-btn--secondary"
                  onClick={() => start()}
                >
                  Start over
                </button>
                <button type="button" className="study-btn study-btn--primary" onClick={leave}>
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
            <p className="study-score-label">
              {known === total ? 'You knew every card' : `You knew ${known} of ${total}`}
            </p>
          </div>
          {again.length > 0 && (
            <section className="study-review" aria-labelledby="study-again-title">
              <h2 id="study-again-title" className="study-section-title">
                To go over again
              </h2>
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

    const ci = run.order[run.pos]
    const card = ci !== undefined ? cards[ci] : undefined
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
            onClose={leave}
          />
        }
        foot={
          run.revealed ? (
            <>
              <button
                type="button"
                className="study-btn study-btn--secondary study-btn--rate"
                onClick={() => rate('again')}
              >
                <RotateCcw size={16} aria-hidden="true" className="study-rate-icon--again" />
                <span>Again</span>
              </button>
              <button
                type="button"
                className="study-btn study-btn--secondary study-btn--rate"
                onClick={() => rate('known')}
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
            <button type="button" className="study-btn study-btn--primary" onClick={reveal}>
              Show answer
            </button>
          )
        }
      >
        <p className="sr-only" aria-live="polite">
          {run.revealed ? 'Answer shown.' : ''}
        </p>
        <div key={ci} className={run.revealed ? 'study-card study-card--revealed' : 'study-card'}>
          {!run.revealed && (
            <button
              type="button"
              className="study-card-reveal"
              tabIndex={-1}
              // A tap target over the whole card; the footer's Show answer is the one AT hears.
              aria-hidden="true"
              onClick={reveal}
            />
          )}
          <div
            className="study-card-front"
            tabIndex={-1}
            ref={run.revealed ? undefined : setFocusTarget}
          >
            <Markdown
              content={card.front}
              sourceIds={sourceIds}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
          </div>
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

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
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
        meta={run ? `You stopped at card ${run.pos + 1} of ${run.order.length}` : null}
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
