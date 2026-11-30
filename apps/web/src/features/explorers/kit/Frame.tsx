import type { ReactNode } from 'react'

/**
 * The box an explorer draws in: a figure on the surface colour. `label` describes its current
 * state for a screen reader; `className` is the explorer's own, for its layout.
 */
export function Frame({
  label,
  labelledBy,
  className,
  children,
}: {
  label?: string
  labelledBy?: string
  className: string
  children: ReactNode
}) {
  return (
    <figure className={`xk-frame ${className}`} aria-label={label} aria-labelledby={labelledBy}>
      {children}
    </figure>
  )
}

/**
 * The line under an explorer that says what it shows now; read out when it changes. `tone`
 * tints it when the state is good or bad news (a read that failed, a filesystem torn by a cut).
 */
export function Caption({
  children,
  id,
  tone,
}: {
  children: ReactNode
  id?: string
  tone?: 'ok' | 'warn' | 'danger'
}) {
  return (
    <p className="xk-caption" id={id} data-tone={tone} aria-live="polite">
      {children}
    </p>
  )
}

/** A quiet note under an explorer: where its numbers come from, what it leaves out. */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="xk-hint">{children}</p>
}
