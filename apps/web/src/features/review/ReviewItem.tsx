import type { QuizConfidence, QuizQuestion } from '@corvus/shared/artifacts'
import { Check, X } from 'lucide-react'
import { splitLead } from '../../lib/study.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { confidenceTag } from './confidence.logic.ts'
import { Citations, type RefProps, ReviewRow } from './StudyChrome.tsx'

const NO_SOURCES: readonly string[] = []

export function ReviewItem({
  question,
  chosen,
  confidence = null,
  typed = null,
  sourceIds,
  activeRef,
  onSelectRef,
}: RefProps & {
  question: QuizQuestion
  chosen: number | null
  confidence?: QuizConfidence | null
  /** What they wrote before seeing the choices, if anything. */
  typed?: string | null
}) {
  const right = chosen === question.answer
  const chosenText = chosen !== null ? question.choices[chosen] : undefined
  const answerText = question.choices[question.answer] ?? ''
  const { lead, rest } = splitLead(question.prompt)
  const tag = confidenceTag(right, confidence)
  const warn = !right && confidence === 'sure'
  return (
    <ReviewRow
      summary={lead}
      badge={
        tag && (
          <span className={warn ? 'study-sure-tag study-sure-tag--warn' : 'study-sure-tag'}>
            {tag}
          </span>
        )
      }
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
      {typed !== null && (
        <div className="study-typed study-typed--review">
          <span className="study-answer-label">You wrote</span>
          <p className="study-typed-text">{typed}</p>
        </div>
      )}
      {!right && (
        <div className="study-answer study-answer--wrong">
          <span className="study-answer-label">
            {chosenText === undefined ? 'Skipped' : typed !== null ? 'You picked' : 'Your answer'}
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
        <span className="study-answer-label">
          {right ? (typed !== null ? 'You picked' : 'Your answer') : 'Answer'}
        </span>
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
