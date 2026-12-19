import { cn } from 'cn'
import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import type { ComponentProps, FormEvent, HTMLAttributes, KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { isImeComposing } from '../../lib/platform.ts'

export type PromptInputProps = Omit<ComponentProps<'form'>, 'onSubmit'> & {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export function PromptInput({ className, ...props }: PromptInputProps) {
  return (
    <form
      data-slot="prompt-input"
      className={cn(
        'flex w-full flex-col rounded-xl border border-border bg-card shadow-xs transition-colors focus-within:border-ring',
        className,
      )}
      {...props}
    />
  )
}

export type PromptInputHeaderProps = HTMLAttributes<HTMLDivElement>

export function PromptInputHeader({ className, ...props }: PromptInputHeaderProps) {
  return (
    <div
      data-slot="prompt-input-header"
      className={cn('flex flex-wrap items-center gap-1.5 px-3 pt-2.5', className)}
      {...props}
    />
  )
}

export type PromptInputTextareaProps = ComponentProps<'textarea'> & {
  onSubmitKey?: () => void
}

export function PromptInputTextarea({
  className,
  onKeyDown,
  onSubmitKey,
  ...props
}: PromptInputTextareaProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    if (event.key === 'Enter' && !event.shiftKey && !isImeComposing(event) && onSubmitKey) {
      event.preventDefault()
      onSubmitKey()
    }
  }

  return (
    <textarea
      data-slot="prompt-input-textarea"
      rows={1}
      className={cn(
        'w-full resize-none border-0 bg-transparent px-3.5 pt-3 pb-2 text-base text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60',
        className,
      )}
      onKeyDown={handleKeyDown}
      {...props}
    />
  )
}

export type PromptInputFooterProps = HTMLAttributes<HTMLDivElement>

export function PromptInputFooter({ className, ...props }: PromptInputFooterProps) {
  return (
    <div
      data-slot="prompt-input-footer"
      className={cn('flex items-center justify-between gap-2 px-2.5 pb-2', className)}
      {...props}
    />
  )
}

export type PromptInputToolsProps = HTMLAttributes<HTMLDivElement>

export function PromptInputTools({ className, ...props }: PromptInputToolsProps) {
  return (
    <div
      data-slot="prompt-input-tools"
      className={cn('flex min-w-0 items-center gap-1.5', className)}
      {...props}
    />
  )
}

export type PromptInputSubmitProps = Omit<ComponentProps<typeof Button>, 'type'> & {
  status?: 'ready' | 'streaming'
  onStop?: () => void
}

export function PromptInputSubmit({
  status = 'ready',
  onStop,
  onClick,
  className,
  ...props
}: PromptInputSubmitProps) {
  if (status === 'streaming') {
    return (
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Stop response"
        className={cn(
          'rounded-lg border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive',
          className,
        )}
        {...props}
        onClick={(event) => {
          onClick?.(event)
          onStop?.()
        }}
      >
        <SquareIcon className="size-3 fill-current" aria-hidden="true" />
      </Button>
    )
  }

  return (
    <Button
      type="submit"
      size="icon-sm"
      aria-label="Send message"
      className={cn('rounded-lg', className)}
      onClick={onClick}
      {...props}
    >
      <ArrowUpIcon className="size-4" aria-hidden="true" />
    </Button>
  )
}
