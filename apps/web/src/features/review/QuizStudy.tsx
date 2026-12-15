import { formatScore } from '@corvus/client/artifacts'
import type {
  ArtifactDto,
  QuizConfidence,
  QuizQuestion,
  SubmitAttemptRequest,
} from '@corvus/shared/artifacts'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useSubmitAttempt } from '../../api/artifacts.ts'
import {
  clearRun,
  loadRun,
  missedQuestionIndices,
  parseQuizRun,
  readAnswerFirstPref,
  readRateConfidencePref,
  readShufflePref,
  saveRun,
  writeAnswerFirstPref,
  writeRateConfidencePref,
  writeShufflePref,
} from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { usePublishReview } from '../../state/companion.ts'
import { confidenceKey } from './confidence.logic.ts'
import { QuestionScreen } from './QuestionScreen.tsx'
import {
  choiceKeyIndex,
  choicesVisible,
  createInitialQuizSession,
  quizSessionReducer,
  type SaveState,
  submissionOnAdvance,
} from './quizRun.logic.ts'
import { ResultsScreen } from './ResultsScreen.tsx'
import { quizReviewContext, withTyped } from './reviewContext.logic.ts'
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

type QuizStudyProps = RefProps & {
  artifact: ArtifactDto
  questions: QuizQuestion[]
  onBack: () => void
  onOpenThread: (threadId: string) => void
  /** The model that made it, by its friendly name ("Opus 5.5"). */
  modelName: string
  onRegenerate: () => void
  onDelete: () => void
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function QuizStudy({
  artifact,
  questions,
  onBack,
  onOpenThread,
  modelName,
  onRegenerate,
  onDelete,
  sourceIds,
  activeRef,
  onSelectRef,
}: QuizStudyProps) {
  const artifactId = artifact.id
  const attempts = artifact.attempts
  const submitAttemptMutation = useSubmitAttempt(artifactId)
  const [session, dispatch] = useReducer(quizSessionReducer, undefined, () =>
    createInitialQuizSession(loadRun(artifactId, (value) => parseQuizRun(value, questions))),
  )
  const { run, view } = session
  const [shuffle, setShuffle] = useState(() => readShufflePref('quiz'))
  const [answerFirst, setAnswerFirst] = useState(readAnswerFirstPref)
  const [rateConfidence, setRateConfidence] = useState(readRateConfidencePref)
  const typedAnswers = useTypedAnswers()
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set())
  const [save, setSave] = useState<SaveState>({ status: 'idle' })

  const running = view.name === 'run' && run !== null
  const currentQuestion = running ? run.order[run.pos] : undefined
  const typed =
    currentQuestion === undefined ? '' : (typedAnswers.typed[String(currentQuestion)] ?? '')
  const choicesShown = !running || choicesVisible(answerFirst, run, shown)
  // Showing the choices counts as a new screen, so focus moves from the answer box to the question.
  const screenKey =
    view.name === 'run' && run
      ? `question:${run.order[run.pos]}:${choicesShown ? 'choices' : 'answer'}`
      : view.name === 'results'
        ? `results:${view.graded.attempt?.id ?? 'run'}`
        : 'intro'
  const { bodyRef, setFocusTarget } = useScreenFocus(screenKey)
  usePublishReview(
    withTyped(
      quizReviewContext(artifactId, run, view.name === 'run', !choicesShown),
      answerFirst ? typed : '',
    ),
  )
  const feedbackRef = useRef<HTMLDivElement | null>(null)

  // Keep the run on disk so a reload, or a phone dropping the tab, resumes it.
  useEffect(() => {
    if (run) saveRun(artifactId, run)
    else clearRun(artifactId)
  }, [artifactId, run])

  /** Bumped per run, so a save that settles late can't report into a newer run. */
  const runSeqRef = useRef(0)

  const resetTyped = typedAnswers.reset
  const start = useCallback(
    (subset?: number[]) => {
      runSeqRef.current += 1
      dispatch({ type: 'start', questions, shuffle, ...(subset ? { subset } : {}) })
      setSave({ status: 'idle' })
      resetTyped()
      setShown(new Set())
    },
    [questions, shuffle, resetTyped],
  )

  const setTypedAnswer = typedAnswers.set
  const typeAnswer = useCallback(
    (text: string) => {
      if (currentQuestion !== undefined) setTypedAnswer(String(currentQuestion), text)
    },
    [currentQuestion, setTypedAnswer],
  )
  const showChoices = useCallback(() => {
    if (currentQuestion === undefined) return
    setShown((prev) => new Set(prev).add(currentQuestion))
  }, [currentQuestion])

  const submit = useCallback(
    async (submission: SubmitAttemptRequest) => {
      const seq = runSeqRef.current
      setSave({ status: 'saving' })
      try {
        await submitAttemptMutation.mutateAsync(submission)
        if (seq === runSeqRef.current) setSave({ status: 'saved' })
      } catch (err: unknown) {
        if (seq !== runSeqRef.current) return
        setSave({
          status: 'error',
          message: err instanceof Error ? err.message : 'Could not save',
          submission,
        })
      }
    },
    [submitAttemptMutation.mutateAsync],
  )

  const select = useCallback((choice: number) => dispatch({ type: 'select', choice }), [])
  const check = useCallback(
    (confidence?: QuizConfidence) =>
      dispatch(confidence ? { type: 'check', confidence } : { type: 'check' }),
    [],
  )
  const dontKnow = useCallback(() => dispatch({ type: 'dont_know' }), [])
  const resume = useCallback(() => dispatch({ type: 'resume' }), [])
  const close = useCallback(() => dispatch({ type: 'close' }), [])

  const advance = useCallback(() => {
    const submission = submissionOnAdvance(run)
    dispatch({ type: 'advance' })
    if (submission) void submit(submission)
  }, [run, submit])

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
        if (!choicesShown) {
          if (event.key === 'Enter' && !enterIsHandled(event.target)) {
            event.preventDefault()
            showChoices()
          }
          return
        }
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
          const confidence = rateConfidence ? confidenceKey(event.key) : null
          if (confidence && qi !== undefined && run.answers[qi] !== null) {
            event.preventDefault()
            check(confidence)
            return
          }
        }
        // With confidence on, Enter only continues: checking takes a Sure, Unsure or Guess.
        if (event.key === 'Enter' && !enterIsHandled(event.target)) {
          if (run.checked) {
            event.preventDefault()
            advance()
          } else if (!rateConfidence) {
            event.preventDefault()
            check()
          }
        }
      } else if (view.name === 'intro' && event.key === 'Enter' && !enterIsHandled(event.target)) {
        event.preventDefault()
        if (run) resume()
        else start()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    view.name,
    run,
    choicesShown,
    rateConfidence,
    showChoices,
    select,
    check,
    advance,
    resume,
    start,
  ])

  const currentRevision = artifact.revision ?? 1
  const lastAttempt = attempts[0] ?? null
  const lastAttemptCurrent = lastAttempt !== null && (lastAttempt.revision ?? 1) === currentRevision
  const lastMissed = useMemo(
    () =>
      lastAttempt && lastAttemptCurrent
        ? missedQuestionIndices(questions, lastAttempt.answers)
        : [],
    [lastAttempt, lastAttemptCurrent, questions],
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
        answerFirst={answerFirst}
        rateConfidence={rateConfidence}
        choicesShown={choicesShown}
        typed={typed}
        onType={typeAnswer}
        onShowChoices={showChoices}
        quizTitle={artifact.title}
        quizId={artifactId}
        onSelect={select}
        onCheck={check}
        onDontKnow={dontKnow}
        onAdvance={advance}
        onClose={close}
        {...refProps}
      />
    )
  }

  if (view.name === 'results') {
    const { graded } = view
    return (
      <ResultsScreen
        quizId={artifactId}
        title={artifact.title}
        graded={graded}
        questions={questions}
        save={graded.attempt ? { status: 'saved' } : save}
        bodyRef={bodyRef}
        setFocusTarget={setFocusTarget}
        onRetrySave={(submission) => void submit(submission)}
        onRetake={(missed) => start(missed)}
        onDone={close}
        {...refProps}
      />
    )
  }

  const staleFiles = artifact.staleFiles ?? artifact.provenance.filter((p) => p.stale).length
  const lastCorrect = questions.length - lastMissed.length
  const canPractice =
    lastAttemptCurrent && lastMissed.length > 0 && lastMissed.length < questions.length
  const lastAttemptTotal = lastAttempt?.answers.length || questions.length
  const meta = run
    ? run.practice
      ? `Practicing missed questions: ${run.pos + 1} of ${run.order.length}`
      : `You stopped at question ${run.pos + 1} of ${run.order.length}`
    : lastAttempt
      ? lastAttemptCurrent
        ? `Last score ${lastCorrect}/${questions.length} · ${formatRelativeTime(lastAttempt.createdAt)}`
        : `Last score ${formatScore(lastAttempt.score, lastAttemptTotal)} · ${formatRelativeTime(lastAttempt.createdAt)}`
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
            <button type="button" className="study-btn study-btn--primary" onClick={resume}>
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
          <OptionSwitch
            label="Answer before choices"
            checked={answerFirst}
            onChange={(next) => {
              setAnswerFirst(next)
              writeAnswerFirstPref(next)
            }}
          />
          <OptionSwitch
            label="Rate confidence"
            checked={rateConfidence}
            onChange={(next) => {
              setRateConfidence(next)
              writeRateConfidencePref(next)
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
                {attempts.slice(0, 8).map((attempt) => {
                  const total = attempt.answers.length || questions.length
                  const isCurrent = (attempt.revision ?? 1) === currentRevision
                  if (!isCurrent) {
                    return (
                      <span
                        key={attempt.id}
                        className="study-attempt study-attempt--prior"
                        title="Attempt from a prior version of this quiz"
                      >
                        <span className="tabular">{formatScore(attempt.score, total)}</span>
                        <span className="study-attempt-age">
                          {formatRelativeTime(attempt.createdAt)} · prior version
                        </span>
                      </span>
                    )
                  }
                  return (
                    <button
                      key={attempt.id}
                      type="button"
                      className="study-attempt"
                      onClick={() =>
                        dispatch({ type: 'show_attempt', questionCount: questions.length, attempt })
                      }
                    >
                      <span className="tabular">{formatScore(attempt.score, total)}</span>
                      <span className="study-attempt-age">
                        {formatRelativeTime(attempt.createdAt)}
                      </span>
                    </button>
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
