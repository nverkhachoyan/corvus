import type { ReactNode } from 'react'

/** Back and Next through a walkthrough of `count` steps, with any extra buttons after them. */
export function StepButtons({
  step,
  count,
  onStep,
  first = 0,
  children,
}: {
  step: number
  count: number
  onStep: (step: number) => void
  /** The lowest step: -1 for walkthroughs that start before their first step. */
  first?: number
  children?: ReactNode
}) {
  return (
    <div className="xk-steps">
      <button
        type="button"
        className="btn"
        onClick={() => onStep(Math.max(first, step - 1))}
        disabled={step <= first}
      >
        Back
      </button>
      <button
        type="button"
        className="btn btn--primary"
        onClick={() => onStep(Math.min(count - 1, step + 1))}
        disabled={step >= count - 1}
      >
        Next
      </button>
      {children}
    </div>
  )
}
