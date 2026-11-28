import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import type { ArtifactDto, AttemptDto, Flashcard, QuizQuestion } from '@corvus/shared'
import { ArrowLeft, ArrowRight, Check, FileText, RotateCcw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getArtifact, submitAttempt } from '../api.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Hint } from '../components/Hint.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { describeScope, formatScore, KIND_LABEL } from '../lib/artifacts.ts'
import { shortRefLabel } from '../lib/refs.ts'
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
}

const NO_SOURCES: readonly string[] = []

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
        <button
          key={ref}
          type="button"
          className={activeRef === ref ? 'ref-chip ref-chip--active' : 'ref-chip'}
          onClick={() => onSelectRef(ref)}
          title={ref}
          aria-label={`Open ${ref}`}
        >
          <FileText size={11} aria-hidden="true" className="ref-chip-icon" />
          <span className="ref-chip-text">{shortRefLabel(ref)}</span>
        </button>
      ))}
    </div>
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
          {artifact.provenance.map((p) => {
            const ref = `${p.sourceId}:${p.path}`
            return (
              <button
                key={ref}
                type="button"
                className={activeRef === ref ? 'ref-chip ref-chip--active' : 'ref-chip'}
                onClick={() => onSelectRef(ref)}
                title={`${ref} at ${p.version}`}
                aria-label={`Open ${ref}`}
              >
                <span className="ref-chip-text">{ref}</span>
                <span className="review-version">
                  @{p.version.replace(/^\w+:/, '').slice(0, 7)}
                </span>
              </button>
            )
          })}
        </div>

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
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null))
  const [result, setResult] = useState<AttemptDto | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scoreRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (result) scoreRef.current?.scrollIntoView({ block: 'nearest' })
  }, [result])

  const answered = answers.filter((a) => a !== null).length
  const correct = result ? questions.filter((q, i) => result.answers[i] === q.answer).length : 0

  async function submitQuiz(): Promise<void> {
    setSubmitting(true)
    setError(null)
    try {
      setResult(await submitAttempt(artifactId, { answers }))
      onSubmitted()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setSubmitting(false)
    }
  }

  function handleSubmit(): void {
    if (answered < questions.length) {
      setConfirmOpen(true)
      return
    }
    void submitQuiz()
  }

  function handleRetake(): void {
    setAnswers(questions.map(() => null))
    setResult(null)
  }

  return (
    <>
      {result && (
        <div className="card review-score" role="status" ref={scoreRef}>
          <span className="review-score-value mono tabular">
            {correct}/{questions.length}
          </span>
          <span className="text-muted mono tabular">{formatScore(result.score)}</span>
          <button
            type="button"
            className="btn btn--ghost btn--sm review-score-retake"
            onClick={handleRetake}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Retake</span>
          </button>
        </div>
      )}

      <ol className="quiz-list">
        {questions.map((q, qi) => {
          const chosen = result ? result.answers[qi] : answers[qi]
          const isRight = result !== null && chosen === q.answer
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a stored quiz never reorders, and prompts may repeat
            <li key={qi} className="card quiz-question">
              <div className="quiz-question-head">
                <span className="label-mono tabular">Q{qi + 1}</span>
                {result && (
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
                disabled={result !== null}
                value={chosen ?? null}
                onValueChange={(next) => {
                  if (typeof next === 'number') {
                    setAnswers((prev) => prev.map((a, i) => (i === qi ? next : a)))
                  }
                }}
              >
                {q.choices.map((choice, ci) => {
                  let cls = 'quiz-choice'
                  if (chosen === ci) cls += ' quiz-choice--chosen'
                  if (result && ci === q.answer) cls += ' quiz-choice--right'
                  if (result && chosen === ci && ci !== q.answer) cls += ' quiz-choice--wrong'
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: choices are fixed; the index is the answer
                    <Radio.Root key={ci} value={ci} className={cls}>
                      <span className="quiz-choice-letter mono">
                        {String.fromCharCode(65 + ci)}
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
              {result && (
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

      {!result && (
        <div className="quiz-actions">
          <span className="text-muted mono tabular">
            {answered}/{questions.length} answered
          </span>
          <button
            type="button"
            className="btn btn--primary"
            disabled={submitting}
            onClick={handleSubmit}
          >
            {submitting ? 'Submitting…' : 'Submit'}
          </button>
        </div>
      )}

      {attempts.length > 0 && (
        <div className="review-attempts">
          <span className="label-mono">ATTEMPTS</span>
          {attempts.slice(0, 10).map((a) => (
            <span key={a.id} className="mono tabular text-muted" title={a.createdAt}>
              {formatScore(a.score)} · {formatRelativeTime(a.createdAt)}
            </span>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={`Submit with ${questions.length - answered} unanswered?`}
        description="Unanswered questions will be marked as skipped."
        confirmLabel="Submit"
        onConfirm={() => {
          setConfirmOpen(false)
          void submitQuiz()
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}

function FlashcardDeck({
  cards,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & { cards: Flashcard[] }) {
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const card = cards[index]

  const go = useCallback(
    (delta: number) => {
      setIndex((i) => Math.min(cards.length - 1, Math.max(0, i + delta)))
      setFlipped(false)
    },
    [cards.length],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest(
          'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="alertdialog"], [role="tablist"], [role="radiogroup"], [role="separator"], [role="group"]',
        )
      ) {
        return
      }
      if (event.key === 'ArrowRight') go(1)
      else if (event.key === 'ArrowLeft') go(-1)
      else if (
        event.key === ' ' &&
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
  }, [go])

  if (!card) return null

  return (
    <div className="deck">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        Card {index + 1} of {cards.length}
        {flipped ? ', answer shown' : ''}
      </div>
      <div className="card flashcard">
        <div className="flashcard-side">
          <span className="label-mono">FRONT</span>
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
            <Citations refs={card.citations} activeRef={activeRef} onSelectRef={onSelectRef} />
          </div>
        ) : (
          <button type="button" className="flashcard-reveal" onClick={() => setFlipped(true)}>
            Show answer <span className="text-muted mono">(Space)</span>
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
          {index + 1} / {cards.length}
        </span>
        <Hint label="Next card (→)" side="top">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={index === cards.length - 1}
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
    </div>
  )
}
