import { cn } from 'cn'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'

export type SuggestionsProps = ComponentProps<'ul'>

export function Suggestions({ className, children, ...props }: SuggestionsProps) {
  return (
    <ul
      data-slot="suggestions"
      className={cn('flex flex-wrap items-center justify-center gap-2', className)}
      {...props}
    >
      {children}
    </ul>
  )
}

export type SuggestionProps = Omit<ComponentProps<typeof Button>, 'onClick'> & {
  suggestion: string
  onClick?: (suggestion: string) => void
}

export function Suggestion({
  suggestion,
  onClick,
  className,
  variant = 'outline',
  size = 'sm',
  children,
  ...props
}: SuggestionProps) {
  return (
    <li>
      <Button
        className={cn(
          'h-auto cursor-pointer rounded-full px-3.5 py-1.5 text-left whitespace-normal',
          className,
        )}
        onClick={() => onClick?.(suggestion)}
        size={size}
        type="button"
        variant={variant}
        {...props}
      >
        {children ?? suggestion}
      </Button>
    </li>
  )
}
