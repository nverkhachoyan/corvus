import type { ReactNode } from 'react'

/** A labelled slider with its value beside the label. */
export function RangeField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  valueText,
  detail,
}: {
  label: ReactNode
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  /** How the value reads beside the label, when the number alone isn't enough. */
  valueText?: ReactNode
  /** What the value means, after it: `platter 0, top`. */
  detail?: ReactNode
}) {
  return (
    <label className="xk-range">
      <span className="xk-label">
        {label} <b>{valueText ?? value}</b>
        {detail !== undefined && <span className="xk-range-detail"> · {detail}</span>}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={max === min}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}
