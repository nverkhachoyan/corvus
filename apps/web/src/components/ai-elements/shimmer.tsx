import { cn } from 'cn'
import { type CSSProperties, memo } from 'react'

export type ShimmerProps = {
  children: string
  className?: string
  duration?: number
}

/** Pure-CSS streaming text shimmer; falls back to static muted text under reduced motion. */
function ShimmerComponent({ children, className, duration = 2 }: ShimmerProps) {
  return (
    <span
      data-slot="shimmer"
      className={cn(
        'inline-block bg-[length:220%_100%] bg-clip-text text-transparent motion-reduce:bg-none motion-reduce:text-muted-foreground',
        'animate-[corvus-shimmer_var(--shimmer-duration,2s)_linear_infinite]',
        className,
      )}
      style={
        {
          '--shimmer-duration': `${duration}s`,
          backgroundImage:
            'linear-gradient(90deg, var(--ink-2) 0%, var(--ink-2) 40%, var(--ink) 50%, var(--ink-2) 60%, var(--ink-2) 100%)',
        } as CSSProperties
      }
    >
      {children}
    </span>
  )
}

export const Shimmer = memo(ShimmerComponent)
