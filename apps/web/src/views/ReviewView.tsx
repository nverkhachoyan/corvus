import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import type {
  ArtifactDto,
  ArtifactKind,
  AttemptDto,
  Flashcard,
  ProvenanceDto,
  QuizQuestion,
} from '@corvus/shared'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Target,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getArtifact, submitAttempt } from '../api.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Hint } from '../components/Hint.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { RefChip } from '../components/RefChip.tsx'
import { describeScope, formatScore, KIND_LABEL } from '../lib/artifacts.ts'
import { buildChoiceOrders, missedQuestionIndices, shuffleIndices } from '../lib/study.ts'
import { formatRelativeTime } from '../lib/time.ts'

type RefProps = {
  sourceIds: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
}

type ReviewViewProps = RefProps & {
  artifactId: string
  onTitleChange: (title: string | null) => void
  onOpenThread: (threadId: string) => void
  /** Leaves Review for the chat or page you were on before. */
  onBack: () => void
  /** An attempt was stored, so the library's last score changed. */
  onAttemptSubmitted: () => void
  /** Opens Generate dialog prefilled with this artifact's scope to regenerate against live files. */
  onRegenerate: (kind: ArtifactKind, topic: string) => void
}

const NO_SOURCES: readonly string[] = []

function isKeyboardBlockedTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(
      target.closest(
        'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="alertdialog"]',
      ),
    )
  )
}

function shortHash(version: string): string {
  return version.replace(/^\w+:/, '').slice(0, 7)
}

function scopeToTopic(artifact: ArtifactDto): string {
  if (artifact.scope.refs && artifact.scope.refs.length > 0) {
    return artifact.scope.refs.join(', ')
  }
  if (artifact.scope.query) return artifact.scope.query
  if (artifact.provenance.length > 0) {
    return artifact.provenance.map((p) => `${p.sourceId}:${p.path}`).join(', ')
  }
  return artifact.title
}

function Citations({
  refs,
  activeRef,
  onSelectRef,
}: {
  refs: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
}) {
  return (
    <div className="review-citations">
      {refs.map((ref) => (
        <RefChip key={ref} refString={ref} active={activeRef === ref} onSelect={onSelectRef} />
      ))}
    </div>
  )
}

function ProvenanceChip({
  entry,
  active,
  onSelect,
}: {
  entry: ProvenanceDto
  active: boolean
  onSelect: (ref: string) => void
}) {
  const ref = `${entry.sourceId}:${entry.path}`
  const savedShort = shortHash(entry.version)
  const currentShort = entry.currentVersion ? shortHash(entry.currentVersion) : null
  const statusHint = entry.missing
    ? `${ref} · saved @${savedShort} (file missing on disk)`
    : entry.stale
      ? `${ref} · saved @${savedShort} → now @${currentShort ?? 'changed'}`
      : `${ref} @${savedShort}`

  return (
    <RefChip
      refString={ref}
      label={ref}
      active={active}
      onSelect={onSelect}
      title={statusHint}
      className={entry.missing ? 'ref-chip--missing' : entry.stale ? 'ref-chip--stale' : undefined}
      trailing={
        <span className="review-version">
          @{savedShort}
          {entry.missing ? ' · missing' : entry.stale ? ' · changed' : ''}
        </span>
      }
    />
  )
}

export function ReviewView({
  artifactId,
  sourceIds,
  activeRef,
  onSelectRef,
  onTitleChange,
  onOpenThread,
  onBack,
  onAttemptSubmitted,
  onRegenerate,
}: ReviewViewProps) {
  const [artifact, setArtifact] = useState<ArtifactDto | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await getArtifact(artifactId, signal)
        setArtifact(next)
        setError(null)
        onTitleChange(next.title)
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Failed to load')
      }
    },
    [artifactId, onTitleChange],
  )

  useEffect(() => {
    setArtifact(null)
    const controller = new AbortController()
    void load(controller.signal)
    return () => {
      controller.abort()
      onTitleChange(null)
    }
  }, [load, onTitleChange])

  if (error) {
    return (
      <section className="review-view" aria-label="Review">
        <div className="review-inner">
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
          <div>
            <button type="button" className="btn btn--ghost" onClick={onBack}>
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back</span>
            </button>
          </div>
        </div>
      </section>
    )
  }

  if (!artifact) {
    return (
      <section className="review-view" aria-label="Review">
        <div className="review-inner chat-state mono" role="status">
          Loading…
        </div>
      </section>
    )
  }

  const refProps = { sourceIds, activeRef, onSelectRef }
  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length

  return (
    <section className="review-view" aria-label="Review">
      <div className="review-inner">
        <header className="review-header">
          <div className="review-header-top">
            <p className="label-mono">
              {KIND_LABEL[artifact.kind].toUpperCase()} · {artifact.itemCount}{' '}
              {artifact.kind === 'quiz' ? 'QUESTIONS' : 'CARDS'}
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
              <ArrowLeft size={13} aria-hidden="true" />
              <span>Back</span>
            </button>
          </div>
          <h1 className="sources-title">{artifact.title}</h1>
          <p className="review-meta mono">
            <span>{describeScope(artifact.scope)}</span>
            <span aria-hidden="true">·</span>
            <span>{artifact.model}</span>
            <span aria-hidden="true">·</span>
            {artifact.threadId ? (
              <button
                type="button"
                className="link-button link-button--muted"
                onClick={() => artifact.threadId && onOpenThread(artifact.threadId)}
              >
                {formatRelativeTime(artifact.createdAt)} in chat
              </button>
            ) : (
              <span>{formatRelativeTime(artifact.createdAt)}</span>
            )}
          </p>
        </header>

        <div className="review-provenance">
          <span className="label-mono">FROM</span>
          {artifact.provenance.map((p) => (
            <ProvenanceChip
              key={`${p.sourceId}:${p.path}`}
              entry={p}
              active={activeRef === `${p.sourceId}:${p.path}`}
              onSelect={onSelectRef}
            />
          ))}
        </div>

        {staleFiles > 0 && (
          <div className="stale-banner" role="status">
            <AlertTriangle size={15} aria-hidden="true" className="stale-banner-icon" />
            <span className="stale-banner-text">
              <strong>
                {staleFiles} cited {staleFiles === 1 ? 'file' : 'files'} changed
              </strong>{' '}
              since this {artifact.kind === 'quiz' ? 'quiz' : 'deck'} was generated.
            </span>
            <button
              type="button"
              className="btn btn--sm stale-banner-btn"
              onClick={() => onRegenerate(artifact.kind, scopeToTopic(artifact))}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>Regenerate</span>
            </button>
          </div>
        )}

        {artifact.kind === 'quiz' ? (
          <QuizRunner
            key={artifact.id}
            artifactId={artifact.id}
            questions={artifact.payload.questions}
            attempts={artifact.attempts}
            onSubmitted={() => {
              void load()
              onAttemptSubmitted()
            }}
            {...refProps}
          />
        ) : (
          <FlashcardDeck key={artifact.id} cards={artifact.payload.cards} {...refProps} />
        )}
      </div>
    </section>
  )
}

function QuizRunner({
  artifactId,
  questions,
  attempts,
  onSubmitted,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  artifactId: string
  questions: QuizQuestion[]
  attempts: AttemptDto[]
  onSubmitted: () => void
}) {
  /** Active subset of canonical question indices (all questions, or missed-only practice). */
  const [subsetIndices, setSubsetIndices] = useState<number[] | null>(null)
  const [shuffleChoices, setShuffleChoices] = useState(false)
  const [choiceOrders, setChoiceOrders] = useState<number[][]>(() =>
    buildChoiceOrders(questions, false),
  )
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null))
  const [result, setResult] = useState<AttemptDto | null>(null)
  const [practiceResult, setPracticeResult] = useState<(number | null)[] | null>(null)
  const [viewingAttemptId, setViewingAttemptId] = useState<number | null>(null)
  const [focusedPos, setFocusedPos] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const scoreRef = useRef<HTMLDivElement | null>(null)
  const questionRefs = useRef<(HTMLLIElement | null)[]>([])

  const isPractice = subsetIndices !== null
  const visibleIndices = useMemo(
    () => subsetIndices ?? questions.map((_, i) => i),
    [subsetIndices, questions],
  )

  const viewedAttempt = useMemo(
    () =>
      viewingAttemptId !== null ? (attempts.find((a) => a.id === viewingAttemptId) ?? null) : null,
    [attempts, viewingAttemptId],
  )

  const gradedAnswers = isPractice
    ? practiceResult
    : viewedAttempt
      ? viewedAttempt.answers
      : result
        ? result.answers
        : null
  const isGraded = gradedAnswers !== null

  useEffect(() => {
    if (result || practiceResult) {
      scoreRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [result, practiceResult])

  const answeredCount = visibleIndices.filter((qi) => answers[qi] !== null).length
  const gradedCorrectCount = gradedAnswers
    ? visibleIndices.filter((qi) => gradedAnswers[qi] === questions[qi]?.answer).length
    : 0
  const gradedMissedIndices = useMemo(() => {
    if (!gradedAnswers) return []
    return visibleIndices.filter((qi) => gradedAnswers[qi] !== questions[qi]?.answer)
  }, [gradedAnswers, visibleIndices, questions])

  const latestAttemptMissed = useMemo(() => {
    const latest = attempts[0]
    if (!latest) return []
    return missedQuestionIndices(questions, latest.answers)
  }, [attempts, questions])

  const focusQuestion = useCallback(
    (pos: number, scroll = true) => {
      const clamped = Math.max(0, Math.min(visibleIndices.length - 1, pos))
      setFocusedPos(clamped)
      if (scroll) {
        const el = questionRefs.current[clamped]
        if (el) {
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
          el.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
        }
      }
    },
    [visibleIndices.length],
  )

  const submitQuiz = useCallback(async () => {
    if (isPractice) {
      setPracticeResult([...answers])
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const saved = await submitAttempt(artifactId, { answers })
      setResult(saved)
      setViewingAttemptId(null)
      onSubmitted()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setSubmitting(false)
    }
  }, [isPractice, answers, artifactId, onSubmitted])

  const handleSubmit = useCallback(() => {
    if (submitting || isGraded) return
    if (answeredCount < visibleIndices.length) {
      setConfirmOpen(true)
      return
    }
    void submitQuiz()
  }, [submitting, isGraded, answeredCount, visibleIndices.length, submitQuiz])

  function startRetake(nextSubset: number[] | null, nextShuffle = shuffleChoices): void {
    setSubsetIndices(nextSubset)
    setShuffleChoices(nextShuffle)
    setChoiceOrders(buildChoiceOrders(questions, nextShuffle))
    setAnswers(questions.map(() => null))
    setResult(null)
    setPracticeResult(null)
    setViewingAttemptId(null)
    setFocusedPos(0)
    setError(null)
  }

  function handleToggleShuffle(): void {
    const next = !shuffleChoices
    setShuffleChoices(next)
    setChoiceOrders(buildChoiceOrders(questions, next))
  }

  // Keyboard-first quiz navigation: J/K (or ↑/↓) between questions, 1–9 / A–I to pick, Enter to submit.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (isKeyboardBlockedTarget(event.target)) return
      if (visibleIndices.length === 0) return

      const key = event.key.toLowerCase()
      if (
        key === 'j' ||
        (event.key === 'ArrowDown' &&
          !(event.target instanceof HTMLElement && event.target.closest('[role="radiogroup"]')))
      ) {
        event.preventDefault()
        focusQuestion(focusedPos + 1)
        return
      }
      if (
        key === 'k' ||
        (event.key === 'ArrowUp' &&
          !(event.target instanceof HTMLElement && event.target.closest('[role="radiogroup"]')))
      ) {
        event.preventDefault()
        focusQuestion(focusedPos - 1)
        return
      }

      if (isGraded) return

      const qi = visibleIndices[focusedPos]
      const q = qi !== undefined ? questions[qi] : undefined
      const order = qi !== undefined ? (choiceOrders[qi] ?? []) : []
      if (!q || qi === undefined) return

      let displayIdx = -1
      if (key >= '1' && key <= '9') {
        displayIdx = Number(key) - 1
      } else if (key.length === 1 && key >= 'a' && key <= 'i') {
        displayIdx = key.charCodeAt(0) - 97
      }
      if (displayIdx >= 0 && displayIdx < order.length) {
        const canonicalIdx = order[displayIdx]
        if (canonicalIdx !== undefined) {
          event.preventDefault()
          setAnswers((prev) => prev.map((a, i) => (i === qi ? canonicalIdx : a)))
        }
        return
      }

      if (
        event.key === 'Enter' &&
        !(event.target instanceof HTMLElement && event.target.closest('button, a'))
      ) {
        event.preventDefault()
        handleSubmit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visibleIndices, focusedPos, isGraded, questions, choiceOrders, focusQuestion, handleSubmit])

  const scoreFraction = visibleIndices.length === 0 ? 0 : gradedCorrectCount / visibleIndices.length

  return (
    <>
      <div className="quiz-toolbar">
        <nav className="quiz-jump-strip" aria-label="Question jump strip">
          {visibleIndices.map((qi, pos) => {
            const q = questions[qi]
            const chosen = gradedAnswers ? gradedAnswers[qi] : answers[qi]
            const isRight = gradedAnswers !== null && q !== undefined && chosen === q.answer
            const isWrong = gradedAnswers !== null && q !== undefined && chosen !== q.answer
            const isAnswered = !isGraded && chosen !== null
            const isFocused = pos === focusedPos
            const cls = [
              'quiz-pill mono tabular',
              isFocused ? 'quiz-pill--focused' : '',
              isRight ? 'quiz-pill--right' : '',
              isWrong ? 'quiz-pill--wrong' : '',
              isAnswered ? 'quiz-pill--answered' : '',
            ]
              .filter(Boolean)
              .join(' ')

            return (
              <button
                key={qi}
                type="button"
                className={cls}
                aria-label={`Jump to question ${qi + 1}`}
                aria-current={isFocused ? 'step' : undefined}
                onClick={() => focusQuestion(pos)}
              >
                {qi + 1}
              </button>
            )
          })}
        </nav>

        <div className="quiz-toolbar-right">
          {!isGraded &&
            !isPractice &&
            latestAttemptMissed.length > 0 &&
            latestAttemptMissed.length < questions.length && (
              <Hint label="Practice only questions missed on your last attempt" side="top">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => startRetake(latestAttemptMissed, true)}
                >
                  <Target size={13} aria-hidden="true" />
                  <span>Missed ({latestAttemptMissed.length})</span>
                </button>
              </Hint>
            )}
          <Hint
            label={
              shuffleChoices ? 'Choices shuffled (click to reset order)' : 'Shuffle choice order'
            }
            side="top"
            align="end"
          >
            <button
              type="button"
              className={
                shuffleChoices ? 'btn btn--ghost btn--sm btn--toggled' : 'btn btn--ghost btn--sm'
              }
              aria-pressed={shuffleChoices}
              onClick={handleToggleShuffle}
            >
              <Shuffle size={13} aria-hidden="true" />
              <span>Shuffle</span>
            </button>
          </Hint>
        </div>
      </div>

      {isPractice && (
        <div className="practice-banner" role="status">
          <span className="label-mono">
            PRACTICE · {visibleIndices.length} MISSED OF {questions.length}
          </span>
          <span className="practice-banner-note">
            Local drill — does not overwrite quiz attempts
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm practice-banner-exit"
            onClick={() => startRetake(null, shuffleChoices)}
          >
            Full quiz
          </button>
        </div>
      )}

      {viewedAttempt && (
        <div className="practice-banner" role="status">
          <span className="label-mono">
            PAST ATTEMPT · {formatRelativeTime(viewedAttempt.createdAt).toUpperCase()}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm practice-banner-exit"
            onClick={() => setViewingAttemptId(null)}
          >
            Close view
          </button>
        </div>
      )}

      {isGraded && (
        <div className="card review-score" role="status" ref={scoreRef}>
          <span className="review-score-value mono tabular">
            {gradedCorrectCount}/{visibleIndices.length}
          </span>
          <span className="text-muted mono tabular">{formatScore(scoreFraction)}</span>
          <div className="review-score-actions">
            {gradedMissedIndices.length > 0 && gradedMissedIndices.length < questions.length && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => startRetake(gradedMissedIndices, true)}
              >
                <Target size={13} aria-hidden="true" />
                <span>Retake missed ({gradedMissedIndices.length})</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => startRetake(null, true)}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{isPractice ? 'Full quiz' : 'Retake all'}</span>
            </button>
          </div>
        </div>
      )}

      <ol className="quiz-list">
        {visibleIndices.map((qi, pos) => {
          const q = questions[qi]
          if (!q) return null
          const chosen = gradedAnswers ? gradedAnswers[qi] : answers[qi]
          const isRight = isGraded && chosen === q.answer
          const isFocused = pos === focusedPos
          const order = choiceOrders[qi] ?? q.choices.map((_, idx) => idx)

          return (
            <li
              key={qi}
              ref={(el) => {
                questionRefs.current[pos] = el
              }}
              className={
                isFocused ? 'card quiz-question quiz-question--focused' : 'card quiz-question'
              }
              onPointerDown={() => setFocusedPos(pos)}
              onFocus={() => setFocusedPos(pos)}
            >
              <div className="quiz-question-head">
                <span className="label-mono tabular">Q{qi + 1}</span>
                {isGraded && (
                  <span
                    className={
                      isRight
                        ? 'quiz-mark quiz-mark--right mono'
                        : 'quiz-mark quiz-mark--wrong mono'
                    }
                  >
                    {isRight ? (
                      <Check size={13} aria-hidden="true" />
                    ) : (
                      <X size={13} aria-hidden="true" />
                    )}
                    {isRight ? 'correct' : chosen === null ? 'skipped' : 'wrong'}
                  </span>
                )}
              </div>
              <Markdown
                content={q.prompt}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
              />
              <RadioGroup
                className="quiz-choices"
                aria-label={`Choices for question ${qi + 1}`}
                name={`q${qi}`}
                disabled={isGraded}
                value={chosen ?? null}
                onValueChange={(next) => {
                  if (typeof next === 'number') {
                    setFocusedPos(pos)
                    setAnswers((prev) => prev.map((a, i) => (i === qi ? next : a)))
                  }
                }}
              >
                {order.map((canonicalIdx, displayIdx) => {
                  const choice = q.choices[canonicalIdx]
                  if (choice === undefined) return null
                  let cls = 'quiz-choice'
                  if (chosen === canonicalIdx) cls += ' quiz-choice--chosen'
                  if (isGraded && canonicalIdx === q.answer) cls += ' quiz-choice--right'
                  if (isGraded && chosen === canonicalIdx && canonicalIdx !== q.answer) {
                    cls += ' quiz-choice--wrong'
                  }
                  return (
                    <Radio.Root key={canonicalIdx} value={canonicalIdx} className={cls}>
                      <span className="quiz-choice-letter mono">
                        {String.fromCharCode(65 + displayIdx)}
                      </span>
                      <Markdown
                        className="markdown--inline"
                        content={choice}
                        sourceIds={NO_SOURCES}
                        activeRef={null}
                        onSelectRef={onSelectRef}
                      />
                    </Radio.Root>
                  )
                })}
              </RadioGroup>
              {isGraded && (
                <div className="quiz-explanation">
                  <Markdown
                    content={q.explanation}
                    sourceIds={sourceIds}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                  <Citations refs={q.citations} activeRef={activeRef} onSelectRef={onSelectRef} />
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {error && (
        <div className="inline-alert inline-alert--error" role="alert">
          {error}
        </div>
      )}

      {!isGraded && (
        <div className="quiz-actions">
          <span className="quiz-key-hint mono">1–4 pick · J/K move · Enter submit</span>
          <span className="text-muted mono tabular">
            {answeredCount}/{visibleIndices.length} answered
          </span>
          <button
            type="button"
            className="btn btn--primary"
            disabled={submitting}
            onClick={handleSubmit}
          >
            {submitting ? 'Submitting…' : isPractice ? 'Check answers' : 'Submit'}
          </button>
        </div>
      )}

      {attempts.length > 0 && (
        <div className="review-attempts">
          <span className="label-mono">ATTEMPTS</span>
          {attempts.slice(0, 10).map((a) => {
            const active = viewingAttemptId === a.id
            return (
              <button
                key={a.id}
                type="button"
                className={
                  active
                    ? 'attempt-chip attempt-chip--active mono tabular'
                    : 'attempt-chip mono tabular'
                }
                title={`View attempt from ${a.createdAt}`}
                aria-pressed={active}
                onClick={() => {
                  setSubsetIndices(null)
                  setPracticeResult(null)
                  setViewingAttemptId(active ? null : a.id)
                }}
              >
                {formatScore(a.score)} · {formatRelativeTime(a.createdAt)}
              </button>
            )
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={`Submit with ${visibleIndices.length - answeredCount} unanswered?`}
        description="Unanswered questions will be marked as skipped."
        confirmLabel={isPractice ? 'Check answers' : 'Submit'}
        onConfirm={() => {
          setConfirmOpen(false)
          void submitQuiz()
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}

type CardRating = 'known' | 'again'

function FlashcardDeck({
  cards,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & { cards: Flashcard[] }) {
  const [order, setOrder] = useState<number[]>(() => cards.map((_, i) => i))
  const [shuffled, setShuffled] = useState(false)
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [ratings, setRatings] = useState<ReadonlyMap<number, CardRating>>(() => new Map())
  const [passDone, setPassDone] = useState(false)

  const currentCardIdx = order[index]
  const card = currentCardIdx !== undefined ? cards[currentCardIdx] : undefined

  const go = useCallback(
    (delta: number) => {
      setPassDone(false)
      setIndex((i) => Math.min(order.length - 1, Math.max(0, i + delta)))
      setFlipped(false)
    },
    [order.length],
  )

  const toggleShuffle = useCallback(() => {
    setShuffled((prev) => {
      const next = !prev
      setOrder(next ? shuffleIndices(cards.length) : cards.map((_, i) => i))
      setIndex(0)
      setFlipped(false)
      setPassDone(false)
      return next
    })
  }, [cards])

  const rateCard = useCallback(
    (rating: CardRating) => {
      if (currentCardIdx === undefined) return
      setRatings((prev) => {
        const next = new Map(prev)
        next.set(currentCardIdx, rating)
        return next
      })
      if (index + 1 >= order.length) {
        setPassDone(true)
        setFlipped(false)
      } else {
        setIndex((i) => i + 1)
        setFlipped(false)
      }
    },
    [currentCardIdx, index, order.length],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (isKeyboardBlockedTarget(event.target)) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest('[role="tablist"], [role="radiogroup"], [role="separator"], [role="group"]')
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (event.key === 'ArrowRight' || key === 'j') {
        event.preventDefault()
        go(1)
      } else if (event.key === 'ArrowLeft' || key === 'k') {
        event.preventDefault()
        go(-1)
      } else if (key === 's') {
        event.preventDefault()
        toggleShuffle()
      } else if (flipped && !passDone && key === '1') {
        event.preventDefault()
        rateCard('again')
      } else if (flipped && !passDone && key === '2') {
        event.preventDefault()
        rateCard('known')
      } else if (
        event.key === ' ' &&
        !passDone &&
        !(
          target instanceof HTMLElement &&
          target.closest('button, a, [role="button"], [role="tab"], [role="radio"]')
        )
      ) {
        event.preventDefault()
        setFlipped((f) => !f)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [go, toggleShuffle, rateCard, flipped, passDone])

  const againIndices = order.filter((ci) => ratings.get(ci) === 'again')
  const knownCount = order.filter((ci) => ratings.get(ci) === 'known').length
  const progressPct =
    order.length === 0 ? 0 : Math.round(((index + (passDone ? 1 : 0)) / order.length) * 100)

  if (cards.length === 0) return null

  return (
    <div className="deck">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {passDone
          ? `Pass complete: ${knownCount} got it, ${againIndices.length} to review again`
          : `Card ${index + 1} of ${order.length}${flipped ? ', answer shown' : ''}`}
      </div>

      <div className="deck-toolbar">
        <div className="deck-progress-wrap">
          <div className="deck-progress-track" aria-hidden="true">
            <div
              className="deck-progress-fill"
              style={{ width: `${Math.min(100, progressPct)}%` }}
            />
          </div>
          <span className="mono tabular text-muted deck-progress-label">
            {passDone ? order.length : index + 1} / {order.length}
            {knownCount > 0 || againIndices.length > 0
              ? ` · ${knownCount} got it · ${againIndices.length} again`
              : ''}
          </span>
        </div>

        <Hint
          label={shuffled ? 'Reset original order (S)' : 'Shuffle cards (S)'}
          side="top"
          align="end"
        >
          <button
            type="button"
            className={shuffled ? 'btn btn--ghost btn--sm btn--toggled' : 'btn btn--ghost btn--sm'}
            aria-pressed={shuffled}
            onClick={toggleShuffle}
          >
            <Shuffle size={13} aria-hidden="true" />
            <span>Shuffle</span>
          </button>
        </Hint>
      </div>

      {passDone ? (
        <div className="card deck-summary" role="status">
          <p className="label-mono">PASS COMPLETE</p>
          <p className="deck-summary-stat mono tabular">
            <strong>{knownCount}</strong> got it · <strong>{againIndices.length}</strong> review
            again
          </p>
          <div className="deck-summary-actions">
            {againIndices.length > 0 && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  setOrder(againIndices)
                  setIndex(0)
                  setFlipped(false)
                  setPassDone(false)
                }}
              >
                <Target size={13} aria-hidden="true" />
                <span>Review missed ({againIndices.length})</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setOrder(shuffled ? shuffleIndices(cards.length) : cards.map((_, i) => i))
                setRatings(new Map())
                setIndex(0)
                setFlipped(false)
                setPassDone(false)
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Restart full deck</span>
            </button>
          </div>
        </div>
      ) : (
        card && (
          <>
            <div className="card flashcard">
              <div className="flashcard-side">
                <div className="flashcard-side-head">
                  <span className="label-mono">FRONT</span>
                  {currentCardIdx !== undefined && ratings.get(currentCardIdx) && (
                    <span
                      className={
                        ratings.get(currentCardIdx) === 'known'
                          ? 'deck-rating-tag deck-rating-tag--known mono'
                          : 'deck-rating-tag deck-rating-tag--again mono'
                      }
                    >
                      {ratings.get(currentCardIdx) === 'known' ? 'got it' : 'review again'}
                    </span>
                  )}
                </div>
                <Markdown
                  content={card.front}
                  sourceIds={sourceIds}
                  activeRef={activeRef}
                  onSelectRef={onSelectRef}
                />
              </div>
              {flipped ? (
                <div className="flashcard-side flashcard-back">
                  <span className="label-mono">BACK</span>
                  <Markdown
                    content={card.back}
                    sourceIds={sourceIds}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                  <Citations
                    refs={card.citations}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                  <div className="flashcard-rate-row">
                    <button
                      type="button"
                      className="btn btn--sm flashcard-rate-again"
                      onClick={() => rateCard('again')}
                    >
                      <span>Review again</span>
                      <kbd className="kbd mono">1</kbd>
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm flashcard-rate-known"
                      onClick={() => rateCard('known')}
                    >
                      <Check size={13} aria-hidden="true" />
                      <span>Got it</span>
                      <kbd className="kbd mono">2</kbd>
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className="flashcard-reveal" onClick={() => setFlipped(true)}>
                  Show answer <kbd className="kbd mono">Space</kbd>
                </button>
              )}
            </div>
            <div className="deck-nav">
              <Hint label="Previous card (←)" side="top">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={index === 0}
                  onClick={() => go(-1)}
                  aria-label="Previous card"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                </button>
              </Hint>
              <span className="mono tabular text-muted">
                {index + 1} / {order.length}
              </span>
              <Hint label="Next card (→)" side="top">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={index === order.length - 1}
                  onClick={() => go(1)}
                  aria-label="Next card"
                >
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </Hint>
              {flipped && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setFlipped(false)}
                >
                  Hide answer
                </button>
              )}
            </div>
          </>
        )
      )}
    </div>
  )
}
