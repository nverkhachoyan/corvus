import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import type { ArtifactDto, AttemptDto, QuizQuestion } from '@corvus/shared'
import { Check, X } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { submitAttempt } from '../../api.ts'
import { Markdown } from '../../components/Markdown.tsx'
import { formatScore } from '../../lib/artifacts.ts'
import {
  clearRun,
  isRunComplete,
  loadRun,
  missedQuestionIndices,
  parseQuizRun,
  plainSummary,
  type QuizRun,
  readShufflePref,
  saveRun,
  scoreAnswers,
  splitLead,
  startQuizRun,
  writeShufflePref,
} from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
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

type QuizStudyProps = RefProps & {
  artifact: ArtifactDto
  questions: QuizQuestion[]
  onBack: () => void
  onOpenThread: (threadId: string) => void
  /** The model that made it, by its friendly name ("Opus 5.5"). */
  modelName: string
  onRegenerate: () => void
  onDelete: () => void
  /** An attempt was stored: reload the artifact and the library's last score. */
  onSubmitted: () => void
}

/** A finished set of answers to show: a run just completed, or a past attempt. */
type Graded = {
  order: number[]
  answers: (number | null)[]
  practice: boolean
  /** Set when showing a stored attempt rather than the run just finished. */
  attempt: AttemptDto | null
}

type View = { name: 'intro' } | { name: 'run' } | { name: 'results'; graded: Graded }

type SaveState =
  | { status: 'idle' | 'saving' | 'saved' }
  | { status: 'error'; message: string; answers: (number | null)[] }

/** `1`–`9` or `a`–`i` as a 0-based choice position. */
function choiceKeyIndex(key: string): number | null {
  if (/^[1-9]$/.test(key)) return Number(key) - 1
  const lower = key.toLowerCase()
  if (/^[a-i]$/.test(lower)) return lower.charCodeAt(0) - 97
  return null
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function withAnswer(run: QuizRun, choice: number | null): QuizRun {
  const qi = run.order[run.pos]
  return { ...run, answers: run.answers.map((a, i) => (i === qi ? choice : a)) }
}

export function QuizStudy({
  artifact,
  questions,
  onBack,
  onOpenThread,
  modelName,
  onRegenerate,
  onDelete,
  onSubmitted,
  sourceIds,
  activeRef,
  onSelectRef,
}: QuizStudyProps) {
  const artifactId = artifact.id
  const attempts = artifact.attempts
  const [run, setRun] = useState<QuizRun | null>(() =>
    loadRun(artifactId, (value) => parseQuizRun(value, questions)),
  )
  const [view, setView] = useState<View>({ name: 'intro' })
  const [shuffle, setShuffle] = useState(() => readShufflePref('quiz'))
  const [save, setSave] = useState<SaveState>({ status: 'idle' })

  const screenKey =
    view.name === 'run' && run
      ? `question:${run.order[run.pos]}`
      : view.name === 'results'
        ? `results:${view.graded.attempt?.id ?? 'run'}`
        : 'intro'
  const { bodyRef, setFocusTarget } = useScreenFocus(screenKey)
  const feedbackRef = useRef<HTMLDivElement | null>(null)

  // Keep the run on disk so a reload, or a phone dropping the tab, resumes it.
  useEffect(() => {
    if (run) saveRun(artifactId, run)
    else clearRun(artifactId)
  }, [artifactId, run])

  /** Bumped per run, so a save that settles late can't report into a newer run. */
  const runSeqRef = useRef(0)

  const show = useCallback((next: View) => setView(next), [])

  const start = useCallback(
    (subset?: number[]) => {
      runSeqRef.current += 1
      setRun(startQuizRun(questions, subset ? { subset, shuffle } : { shuffle }))
      setSave({ status: 'idle' })
      show({ name: 'run' })
    },
    [questions, shuffle, show],
  )

  const submit = useCallback(
    async (answers: (number | null)[]) => {
      const seq = runSeqRef.current
      setSave({ status: 'saving' })
      try {
        await submitAttempt(artifactId, { answers })
        onSubmitted()
        if (seq === runSeqRef.current) setSave({ status: 'saved' })
      } catch (err: unknown) {
        if (seq !== runSeqRef.current) return
        setSave({
          status: 'error',
          message: err instanceof Error ? err.message : 'Could not save',
          answers,
        })
      }
    },
    [artifactId, onSubmitted],
  )

  const select = useCallback((choice: number) => {
    setRun((r) => (r && !r.checked ? withAnswer(r, choice) : r))
  }, [])

  const check = useCallback(() => {
    setRun((r) => {
      if (!r || r.checked) return r
      const qi = r.order[r.pos]
      return qi !== undefined && r.answers[qi] !== null ? { ...r, checked: true } : r
    })
  }, [])

  const dontKnow = useCallback(() => {
    setRun((r) => (r && !r.checked ? { ...withAnswer(r, null), checked: true } : r))
  }, [])

  const advance = useCallback(() => {
    if (!run?.checked) return
    if (isRunComplete(run)) {
      setRun(null)
      show({
        name: 'results',
        graded: { order: run.order, answers: run.answers, practice: run.practice, attempt: null },
      })
      if (!run.practice) void submit(run.answers)
      return
    }
    setRun({ ...run, pos: run.pos + 1, checked: false })
  }, [run, show, submit])

  const checkedNow = view.name === 'run' && run !== null && run.checked

  // After checking, bring the explanation into view without losing the question.
  useEffect(() => {
    if (!checkedNow) return
    const body = bodyRef.current
    const feedback = feedbackRef.current
    if (!body || !feedback) return
    const bodyBox = body.getBoundingClientRect()
    const box = feedback.getBoundingClientRect()
    const hidden = box.bottom - bodyBox.bottom
    if (hidden <= 0) return
    const maxShift = box.top - bodyBox.top - 16
    body.scrollBy({
      top: Math.max(0, Math.min(hidden + 20, maxShift)),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }, [checkedNow, bodyRef])

  // Keyboard: 1–6 or A–F choose, Enter checks then continues (Enter on the cover starts).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      if (!isStudyKey(event.target)) return
      const onChoice = event.target instanceof HTMLElement && event.target.closest('[role="radio"]')
      // Radios cancel Enter themselves; that Enter is still ours.
      if (event.defaultPrevented && !onChoice) return

      if (view.name === 'run' && run) {
        if (!run.checked) {
          const qi = run.order[run.pos]
          const order = qi !== undefined ? run.choiceOrders[qi] : undefined
          const idx = choiceKeyIndex(event.key)
          const choice = idx !== null ? order?.[idx] : undefined
          if (choice !== undefined) {
            event.preventDefault()
            select(choice)
            return
          }
        }
        if (event.key === 'Enter' && !enterIsHandled(event.target)) {
          event.preventDefault()
          if (run.checked) advance()
          else check()
        }
      } else if (view.name === 'intro' && event.key === 'Enter' && !enterIsHandled(event.target)) {
        event.preventDefault()
        if (run) show({ name: 'run' })
        else start()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view.name, run, select, check, advance, show, start])

  const lastAttempt = attempts[0] ?? null
  const lastMissed = useMemo(
    () => (lastAttempt ? missedQuestionIndices(questions, lastAttempt.answers) : []),
    [lastAttempt, questions],
  )
  const refProps = { sourceIds, activeRef, onSelectRef }

  if (view.name === 'run' && run) {
    return (
      <QuestionScreen
        run={run}
        questions={questions}
        bodyRef={bodyRef}
        feedbackRef={feedbackRef}
        setFocusTarget={setFocusTarget}
        onSelect={select}
        onCheck={check}
        onDontKnow={dontKnow}
        onAdvance={advance}
        onClose={() => show({ name: 'intro' })}
        {...refProps}
      />
    )
  }

  if (view.name === 'results') {
    const { graded } = view
    return (
      <ResultsScreen
        graded={graded}
        questions={questions}
        save={graded.attempt ? { status: 'saved' } : save}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onRetrySave={(answers) => void submit(answers)}
        onRetake={(missed) => start(missed)}
        onDone={() => show({ name: 'intro' })}
        {...refProps}
      />
    )
  }

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
  const lastCorrect = questions.length - lastMissed.length
  const canPractice = lastMissed.length > 0 && lastMissed.length < questions.length
  const meta = run
    ? run.practice
      ? `Practicing missed questions: ${run.pos + 1} of ${run.order.length}`
      : `You stopped at question ${run.pos + 1} of ${run.order.length}`
    : lastAttempt
      ? `Last score ${lastCorrect}/${questions.length} · ${formatRelativeTime(lastAttempt.createdAt)}`
      : null

  return (
    <StudyScreen
      label="Quiz"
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
              onClick={() => show({ name: 'run' })}
            >
              Resume
            </button>
          </>
        ) : (
          <>
            {canPractice && (
              <button
                type="button"
                className="study-btn study-btn--secondary"
                onClick={() => start(lastMissed)}
              >
                Practice {lastMissed.length} missed
              </button>
            )}
            <button type="button" className="study-btn study-btn--primary" onClick={() => start()}>
              {lastAttempt ? 'Retake quiz' : 'Start quiz'}
            </button>
          </>
        )
      }
    >
      <StudyIntro
        kicker={`Quiz · ${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`}
        title={artifact.title}
        meta={meta}
        titleRef={setFocusTarget}
      >
        {staleFiles > 0 && (
          <StaleNotice count={staleFiles} noun="quiz" onRegenerate={onRegenerate} />
        )}
        <div className="study-options">
          <OptionSwitch
            label="Shuffle answers"
            checked={shuffle}
            onChange={(next) => {
              setShuffle(next)
              writeShufflePref('quiz', next)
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
          {attempts.length > 0 && (
            <div className="study-fact">
              <dt>Attempts</dt>
              <dd className="study-fact-list">
                {attempts.slice(0, 8).map((attempt) => (
                  <button
                    key={attempt.id}
                    type="button"
                    className="study-attempt"
                    onClick={() =>
                      show({
                        name: 'results',
                        graded: {
                          order: questions.map((_, i) => i),
                          answers: attempt.answers,
                          practice: false,
                          attempt,
                        },
                      })
                    }
                  >
                    <span className="tabular">{formatScore(attempt.score, questions.length)}</span>
                    <span className="study-attempt-age">
                      {formatRelativeTime(attempt.createdAt)}
                    </span>
                  </button>
                ))}
              </dd>
            </div>
          )}
        </ArtifactDetails>
      </StudyIntro>
    </StudyScreen>
  )
}

function QuestionScreen({
  run,
  questions,
  bodyRef,
  feedbackRef,
  setFocusTarget,
  onSelect,
  onCheck,
  onDontKnow,
  onAdvance,
  onClose,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  run: QuizRun
  questions: QuizQuestion[]
  bodyRef: RefObject<HTMLDivElement | null>
  feedbackRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onSelect: (choice: number) => void
  onCheck: () => void
  onDontKnow: () => void
  onAdvance: () => void
  onClose: () => void
}) {
  const promptId = useId()
  const qi = run.order[run.pos]
  const q = qi !== undefined ? questions[qi] : undefined
  if (qi === undefined || !q) return null
  const order = run.choiceOrders[qi] ?? q.choices.map((_, i) => i)
  const chosen = run.answers[qi] ?? null
  const verdict = !run.checked
    ? null
    : chosen === null
      ? 'skipped'
      : chosen === q.answer
        ? 'right'
        : 'wrong'
  const answerText = q.choices[q.answer] ?? ''
  const last = isRunComplete(run)

  return (
    <StudyScreen
      label="Quiz"
      bodyRef={bodyRef}
      head={
        <StudyProgress
          done={run.pos + (run.checked ? 1 : 0)}
          current={run.pos + 1}
          total={run.order.length}
          noun="Question"
          onClose={onClose}
        />
      }
      foot={
        <>
          {!run.checked && (
            <button type="button" className="study-btn study-btn--quiet" onClick={onDontKnow}>
              I don't know
            </button>
          )}
          <button
            type="button"
            className="study-btn study-btn--primary"
            disabled={!run.checked && chosen === null}
            onClick={run.checked ? onAdvance : onCheck}
          >
            {run.checked ? (last ? 'See results' : 'Continue') : 'Check'}
          </button>
        </>
      }
    >
      <p className="sr-only" aria-live="polite">
        {verdict === 'right'
          ? 'Correct.'
          : verdict
            ? `${verdict === 'wrong' ? 'Incorrect' : 'Skipped'}. The answer is: ${plainSummary(answerText)}`
            : ''}
      </p>
      <div key={qi} className="study-question">
        <div id={promptId} className="study-prompt" tabIndex={-1} ref={setFocusTarget}>
          <Markdown
            content={q.prompt}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        </div>
        <RadioGroup
          className="study-choices"
          aria-labelledby={promptId}
          value={chosen}
          disabled={run.checked}
          onValueChange={(next) => {
            if (typeof next === 'number') onSelect(next)
          }}
        >
          {order.map((ci) => {
            const choice = q.choices[ci]
            if (choice === undefined) return null
            const state = !run.checked
              ? null
              : ci === q.answer
                ? 'right'
                : ci === chosen
                  ? 'wrong'
                  : 'dim'
            return (
              <Radio.Root
                key={ci}
                value={ci}
                className={state ? `study-choice study-choice--${state}` : 'study-choice'}
              >
                <span className="study-choice-key" aria-hidden="true">
                  {state === 'right' ? (
                    <Check size={13} strokeWidth={3} />
                  ) : state === 'wrong' ? (
                    <X size={13} strokeWidth={3} />
                  ) : null}
                </span>
                <Markdown
                  className="markdown--inline study-choice-text"
                  content={choice}
                  sourceIds={NO_SOURCES}
                  activeRef={null}
                  onSelectRef={onSelectRef}
                />
                {/* After Check the ✓ and ✗ are icons only; say what they mean. */}
                {state === 'right' && (
                  <span className="sr-only">
                    {ci === chosen ? ', your answer, correct' : ', correct answer'}
                  </span>
                )}
                {state === 'wrong' && <span className="sr-only">, your answer, incorrect</span>}
              </Radio.Root>
            )
          })}
        </RadioGroup>
        {verdict && (
          <div className="study-feedback" ref={feedbackRef}>
            <p className={`study-verdict study-verdict--${verdict}`}>
              {verdict === 'right' && <Check size={18} strokeWidth={2.5} aria-hidden="true" />}
              {verdict === 'wrong' && <X size={18} strokeWidth={2.5} aria-hidden="true" />}
              <span>
                {verdict === 'right'
                  ? 'Correct'
                  : verdict === 'wrong'
                    ? 'Not quite'
                    : "Here's the answer"}
              </span>
            </p>
            <div className="study-explanation">
              <Markdown
                content={q.explanation}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
              />
            </div>
            <Citations
              refs={q.citations}
              shownIn={q.explanation}
              activeRef={activeRef}
              onSelectRef={onSelectRef}
            />
          </div>
        )}
      </div>
    </StudyScreen>
  )
}

function ResultsScreen({
  graded,
  questions,
  save,
  bodyRef,
  setFocusTarget,
  onRetrySave,
  onRetake,
  onDone,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  graded: Graded
  questions: QuizQuestion[]
  save: SaveState
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onRetrySave: (answers: (number | null)[]) => void
  onRetake: (missed: number[]) => void
  onDone: () => void
}) {
  const { correct, total, missed } = scoreAnswers(questions, graded.order, graded.answers)
  const note = graded.attempt
    ? `Attempt from ${formatRelativeTime(graded.attempt.createdAt)}`
    : graded.practice
      ? 'Practice round, not saved'
      : null

  return (
    <StudyScreen
      label="Quiz results"
      bodyRef={bodyRef}
      head={
        graded.attempt ? (
          <BackButton onBack={onDone} />
        ) : (
          <StudyProgress
            done={total}
            current={total}
            total={total}
            noun="Question"
            onClose={onDone}
          />
        )
      }
      foot={
        missed.length > 0 ? (
          <>
            <button type="button" className="study-btn study-btn--secondary" onClick={onDone}>
              Done
            </button>
            <button
              type="button"
              className="study-btn study-btn--primary"
              onClick={() => onRetake(missed)}
            >
              Retake {missed.length} missed
            </button>
          </>
        ) : (
          <button type="button" className="study-btn study-btn--primary" onClick={onDone}>
            Done
          </button>
        )
      }
    >
      <div className="study-score" tabIndex={-1} ref={setFocusTarget}>
        <p className="study-score-value tabular">
          {correct}
          <span className="study-score-of">/{total}</span>
        </p>
        {correct === total && <p className="study-score-label">All correct</p>}
        {note && <p className="study-score-note">{note}</p>}
        {save.status === 'error' && (
          <p className="study-score-error" role="alert">
            Couldn't save this attempt ({save.message}).{' '}
            <button type="button" className="link-button" onClick={() => onRetrySave(save.answers)}>
              Try again
            </button>
          </p>
        )}
      </div>
      <section className="study-review" aria-labelledby="study-review-title">
        <h2 id="study-review-title" className="study-section-title">
          Review
        </h2>
        <ol className="study-review-list">
          {graded.order.map((qi) => {
            const q = questions[qi]
            if (!q) return null
            return (
              <ReviewItem
                key={qi}
                question={q}
                chosen={graded.answers[qi] ?? null}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
              />
            )
          })}
        </ol>
      </section>
    </StudyScreen>
  )
}

function ReviewItem({
  question,
  chosen,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & { question: QuizQuestion; chosen: number | null }) {
  const right = chosen === question.answer
  const chosenText = chosen !== null ? question.choices[chosen] : undefined
  const answerText = question.choices[question.answer] ?? ''
  const { lead, rest } = splitLead(question.prompt)
  return (
    <ReviewRow
      summary={lead}
      mark={
        <span className={right ? 'study-mark study-mark--right' : 'study-mark study-mark--wrong'}>
          {right ? (
            <Check size={13} strokeWidth={3} aria-hidden="true" />
          ) : (
            <X size={13} strokeWidth={3} aria-hidden="true" />
          )}
          <span className="sr-only">
            {right ? 'Correct' : chosen === null ? 'Skipped' : 'Incorrect'}:{' '}
          </span>
        </span>
      }
    >
      {rest && (
        <Markdown
          content={rest}
          sourceIds={NO_SOURCES}
          activeRef={null}
          onSelectRef={onSelectRef}
        />
      )}
      {!right && (
        <div className="study-answer study-answer--wrong">
          <span className="study-answer-label">
            {chosenText === undefined ? 'Skipped' : 'Your answer'}
          </span>
          {chosenText !== undefined && (
            <Markdown
              className="markdown--inline"
              content={chosenText}
              sourceIds={NO_SOURCES}
              activeRef={null}
              onSelectRef={onSelectRef}
            />
          )}
        </div>
      )}
      <div className="study-answer study-answer--right">
        <span className="study-answer-label">{right ? 'Your answer' : 'Answer'}</span>
        <Markdown
          className="markdown--inline"
          content={answerText}
          sourceIds={NO_SOURCES}
          activeRef={null}
          onSelectRef={onSelectRef}
        />
      </div>
      <div className="study-explanation">
        <Markdown
          content={question.explanation}
          sourceIds={sourceIds}
          activeRef={activeRef}
          onSelectRef={onSelectRef}
        />
      </div>
      <Citations
        refs={question.citations}
        shownIn={question.explanation}
        activeRef={activeRef}
        onSelectRef={onSelectRef}
      />
    </ReviewRow>
  )
}
