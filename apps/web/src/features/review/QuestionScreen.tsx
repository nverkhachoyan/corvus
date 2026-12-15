import { Radio } from '@base-ui/react/radio'
import { MAX_TYPED_ANSWER, type QuizConfidence, type QuizQuestion } from '@corvus/shared/artifacts'
import { Check, X } from 'lucide-react'
import { type RefObject, useId } from 'react'
import { RadioGroup } from '@/components/ui/radio-group'
import { isRunComplete, plainSummary, type QuizRun } from '../../lib/study.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { CONFIDENCE_CHOICES, confidenceFeedback } from './confidence.logic.ts'
import { Citations, type RefProps, StudyProgress, StudyScreen } from './StudyChrome.tsx'
import { AnswerBox, TypedAnswerShown } from './TypedAnswer.tsx'
import { hasTyped, quizComparePrompt } from './typedAnswer.logic.ts'

const NO_SOURCES: readonly string[] = []

export function QuestionScreen({
  run,
  questions,
  bodyRef,
  feedbackRef,
  setFocusTarget,
  answerFirst,
  rateConfidence,
  choicesShown,
  typed,
  onType,
  onShowChoices,
  quizTitle,
  quizId,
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
  answerFirst: boolean
  rateConfidence: boolean
  choicesShown: boolean
  typed: string
  onType: (text: string) => void
  onShowChoices: () => void
  quizTitle: string
  quizId: string
  onSelect: (choice: number) => void
  onCheck: (confidence?: QuizConfidence) => void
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
  const confidence = run.confidence[qi] ?? null
  const sureness =
    verdict === 'right' || verdict === 'wrong'
      ? confidenceFeedback(verdict === 'right', confidence)
      : null
  const askConfidence = rateConfidence && choicesShown && !run.checked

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
          {askConfidence ? (
            <fieldset className="study-confidence" disabled={chosen === null}>
              <legend className="study-confidence-label">How sure?</legend>
              {CONFIDENCE_CHOICES.map((choice) => (
                <button
                  key={choice.level}
                  type="button"
                  className="study-btn study-btn--secondary"
                  title={`Check, marked ${choice.label.toLowerCase()} (${choice.key})`}
                  onClick={() => onCheck(choice.level)}
                >
                  {choice.label}
                  <span className="study-confidence-key" aria-hidden="true">
                    {choice.key}
                  </span>
                </button>
              ))}
            </fieldset>
          ) : choicesShown ? (
            <button
              type="button"
              className="study-btn study-btn--primary"
              disabled={!run.checked && chosen === null}
              onClick={run.checked ? onAdvance : () => onCheck()}
            >
              {run.checked ? (last ? 'See results' : 'Continue') : 'Check'}
            </button>
          ) : (
            <button type="button" className="study-btn study-btn--primary" onClick={onShowChoices}>
              Show choices
            </button>
          )}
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
        <div
          id={promptId}
          className="study-prompt"
          tabIndex={-1}
          ref={choicesShown ? setFocusTarget : undefined}
        >
          <Markdown
            content={q.prompt}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        </div>
        {!choicesShown && (
          <AnswerBox
            value={typed}
            onChange={onType}
            onSubmit={onShowChoices}
            inputRef={setFocusTarget}
            placeholder="Answer from memory, then press Enter to see the choices"
            enterHint="Enter shows the choices."
            maxLength={MAX_TYPED_ANSWER}
          />
        )}
        {choicesShown && answerFirst && !run.checked && (
          <div className="study-typed">
            <span className="study-answer-label">Your answer</span>
            {hasTyped(typed) ? (
              <p className="study-typed-text">{typed.trim()}</p>
            ) : (
              <p className="study-typed-empty">No answer written</p>
            )}
          </div>
        )}
        {choicesShown && (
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
        )}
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
            {sureness && (
              <p className={`study-sureness study-sureness--${sureness.tone}`}>{sureness.text}</p>
            )}
            <div className="study-explanation">
              <Markdown
                content={q.explanation}
                sourceIds={sourceIds}
                activeRef={activeRef}
                onSelectRef={onSelectRef}
              />
            </div>
            {answerFirst && (
              <TypedAnswerShown
                value={typed}
                emptyLabel="No answer written"
                comparePrompt={quizComparePrompt({
                  quizTitle,
                  quizId,
                  questionIndex: qi,
                  question: q,
                  typed,
                  picked: chosen,
                })}
              />
            )}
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
