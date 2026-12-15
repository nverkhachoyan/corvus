import type { QuizQuestion, SubmitAttemptRequest } from '@corvus/shared/artifacts'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { scoreAnswers } from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import {
  calibration,
  calibrationNote,
  confidentMisses,
  relearnCount,
  toRelearn,
} from './confidence.logic.ts'
import { quizDrillPrompt } from './drill.logic.ts'
import { MissedCards } from './MissedCards.tsx'
import type { Graded, SaveState } from './quizRun.logic.ts'
import { ReviewItem } from './ReviewItem.tsx'
import { StudyButton } from './StudyButton.tsx'
import {
  BackButton,
  type RefProps,
  StudyProgress,
  StudyScreen,
  StudySectionHead,
} from './StudyChrome.tsx'

export function ResultsScreen({
  quizId,
  title,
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
  quizId: string
  title: string
  graded: Graded
  questions: QuizQuestion[]
  save: SaveState
  bodyRef: RefObject<HTMLDivElement | null>
  setFocusTarget: (el: HTMLElement | null) => void
  onRetrySave: (submission: SubmitAttemptRequest) => void
  onRetake: (questions: number[]) => void
  onDone: () => void
}) {
  const { correct, total, missed } = scoreAnswers(questions, graded.order, graded.answers)
  const relearn = toRelearn(questions, graded)
  const { guessed } = relearn
  const rows = calibration(questions, graded)
  const calibrationText = calibrationNote(confidentMisses(questions, graded).length, guessed.length)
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
        relearn.order.length > 0 ? (
          <>
            <StudyButton tone="secondary" onClick={onDone}>
              Done
            </StudyButton>
            <StudyButton tone="primary" onClick={() => onRetake(relearn.order)}>
              Retake {relearnCount(relearn)}
            </StudyButton>
          </>
        ) : (
          <StudyButton tone="primary" onClick={onDone}>
            Done
          </StudyButton>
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
            <Button
              type="button"
              variant="text-link"
              size="inline"
              className="font-semibold text-[var(--danger)] underline hover:text-[var(--danger)]"
              onClick={() => onRetrySave(save.submission)}
            >
              Try again
            </Button>
          </p>
        )}
        {rows.length > 0 && (
          <div className="study-calibration">
            <ul className="study-calibration-list" aria-label="Right by confidence">
              {rows.map((row) => (
                <li key={row.level}>
                  <span className="study-calibration-level">{row.label}</span>{' '}
                  <span className="tabular">
                    {row.right}/{row.rated}
                  </span>{' '}
                  right
                </li>
              ))}
            </ul>
            {calibrationText && <p className="study-calibration-note">{calibrationText}</p>}
          </div>
        )}
      </div>
      <section className="study-review" aria-labelledby="study-review-title">
        <StudySectionHead
          id="study-review-title"
          title="Review"
          drillPrompt={quizDrillPrompt(
            title,
            questions,
            missed,
            graded.answers,
            graded.confidence,
            guessed,
            graded.typed,
          )}
        >
          <MissedCards quizId={quizId} missed={[...missed, ...guessed]} />
        </StudySectionHead>
        <ol className="study-review-list">
          {graded.order.map((qi) => {
            const q = questions[qi]
            if (!q) return null
            return (
              <ReviewItem
                key={qi}
                question={q}
                chosen={graded.answers[qi] ?? null}
                confidence={graded.confidence[qi] ?? null}
                typed={graded.typed[qi] ?? null}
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
