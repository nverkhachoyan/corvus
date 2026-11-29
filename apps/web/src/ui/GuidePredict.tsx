import './guide-blocks.css'
import { Children, createContext, type ReactNode, useContext, useState } from 'react'

type PredictState = { chosen: number | null; choose: (index: number) => void }

const PredictContext = createContext<PredictState | null>(null)

/**
 * A guide's "predict first" block: a question and options. Picking one shows its feedback;
 * a wrong pick can be followed by another (ADR-0008). Answers aren't saved yet.
 */
export function GuidePredict({ children }: { children: ReactNode }) {
  const [chosen, setChosen] = useState<number | null>(null)
  return (
    <PredictContext.Provider value={{ chosen, choose: setChosen }}>
      <fieldset className="guide-predict">
        <legend className="guide-predict-kicker">Predict first</legend>
        {children}
      </fieldset>
    </PredictContext.Provider>
  )
}

/** One option: its label is a button; its feedback shows once it's picked. */
export function GuideOption({
  index,
  correct,
  children,
}: {
  index: number
  correct: boolean
  children: ReactNode
}) {
  const predict = useContext(PredictContext)
  const [label, ...feedback] = Children.toArray(children).filter(
    (child) => !(typeof child === 'string' && child.trim() === ''),
  )
  const picked = predict?.chosen === index
  const state = picked ? (correct ? 'right' : 'wrong') : 'open'
  return (
    <div className="guide-option" data-state={state}>
      <button
        type="button"
        className="guide-option-button"
        aria-pressed={picked}
        onClick={() => predict?.choose(index)}
      >
        {label}
      </button>
      {picked && (
        <div className="guide-option-feedback" aria-live="polite">
          <p className="guide-option-verdict">{correct ? 'Right.' : 'Not quite.'}</p>
          {feedback}
        </div>
      )}
    </div>
  )
}
