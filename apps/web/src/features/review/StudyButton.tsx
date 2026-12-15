import { cn } from 'cn'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'

const VARIANTS = { primary: 'default', secondary: 'outline', quiet: 'ghost' } as const

type StudyButtonProps = Omit<ComponentProps<typeof Button>, 'variant' | 'size' | 'className'> & {
  tone: keyof typeof VARIANTS
  className?: string
}

export function StudyButton({ tone, className, ...props }: StudyButtonProps) {
  return (
    <Button
      type="button"
      variant={VARIANTS[tone]}
      size="study"
      className={cn('study-btn', `study-btn--${tone}`, className)}
      {...props}
    />
  )
}
