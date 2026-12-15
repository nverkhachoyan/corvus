import type { QuizQuestion } from '@corvus/shared/artifacts'
import type { RefObject } from 'react'
import { scoreAnswers } from '../../lib/study.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { quizDrillPrompt } from './drill.logic.ts'
import { MissedCards } from './MissedCards.tsx'
import type { Graded, SaveState } from './quizRun.logic.ts'
import { ReviewItem } from './ReviewItem.tsx'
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
        <StudySectionHead
          id="study-review-title"
          title="Review"
          drillPrompt={quizDrillPrompt(title, questions, missed, graded.answers)}
        >
          <MissedCards quizId={quizId} missed={missed} />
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
