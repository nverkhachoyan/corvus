import type { ReactNode } from 'react'

export type SegmentedOption<T> = {
  value: T
  label: ReactNode
  /** A second, smaller line under the label. */
  detail?: ReactNode
}

/**
 * A labelled choice of one option out of a few, as pressed buttons: the control most explorers
 * are driven by. `stack` lists options one per line, for long labels on a phone.
 */
export function Segmented<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  hideLabel = false,
  stack = false,
  className,
}: {
  label: ReactNode
  options: readonly SegmentedOption<T>[]
  /** The chosen option's value; null when none of them is (a custom value, say). */
  value: T | null
  onChange: (value: T) => void
  hideLabel?: boolean
  stack?: boolean
  className?: string
}) {
  return (
    <fieldset className={className ? `xk-field ${className}` : 'xk-field'}>
      <legend className={hideLabel ? 'xk-label xk-visually-hidden' : 'xk-label'}>{label}</legend>
      <div className="xk-seg" data-stack={stack || undefined}>
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            className="xk-seg-option"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            {option.detail !== undefined && <small>{option.detail}</small>}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
