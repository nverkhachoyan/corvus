import './state-line.css'
import type { ReactNode } from 'react'

type StateLineProps = {
  children: ReactNode
  /** Danger-coloured text, announced as an alert. Otherwise muted and announced politely. */
  error?: boolean
  /** Adds a "Try again" link at the end of the line. */
  onRetry?: () => void
  className?: string
  id?: string
}

/** The one quiet line every view uses for loading, empty and error states: no box, no banner. */
export function StateLine({ children, error = false, onRetry, className, id }: StateLineProps) {
  return (
    <p
      id={id}
      className={['state-line', error ? 'state-line--error' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      role={error ? 'alert' : 'status'}
    >
      {children}
      {onRetry && (
        <>
          {' '}
          <button type="button" className="state-line-retry" onClick={onRetry}>
            Try again
          </button>
        </>
      )}
    </p>
  )
}
