import { cn } from 'cn'
import type { ComponentProps, HTMLAttributes } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export type MessageProps = HTMLAttributes<HTMLElement> & {
  from: 'user' | 'assistant'
}

export function Message({ className, from, ...props }: MessageProps) {
  return (
    <article
      data-slot="message"
      data-from={from}
      className={cn(
        'group flex w-full flex-col gap-1.5',
        from === 'user' ? 'is-user items-end' : 'is-assistant items-start',
        className,
      )}
      {...props}
    />
  )
}

export type MessageContentProps = HTMLAttributes<HTMLDivElement>

export function MessageContent({ children, className, ...props }: MessageContentProps) {
  return (
    <div
      data-slot="message-content"
      className={cn(
        'flex max-w-full flex-col gap-2 overflow-hidden text-base',
        'group-[.is-user]:rounded-2xl group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-2.5 group-[.is-user]:text-foreground',
        'group-[.is-assistant]:w-full group-[.is-assistant]:text-foreground',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export type MessageActionsProps = ComponentProps<'div'>

export function MessageActions({ className, children, ...props }: MessageActionsProps) {
  return (
    <div
      data-slot="message-actions"
      className={cn('flex items-center gap-1', className)}
      {...props}
    >
      {children}
    </div>
  )
}

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string
  label?: string
}

export function MessageAction({
  tooltip,
  children,
  label,
  variant = 'ghost',
  size = 'icon-xs',
  className,
  ...props
}: MessageActionProps) {
  const button = (
    <Button
      size={size}
      type="button"
      variant={variant}
      aria-label={label ?? tooltip}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      {...props}
    >
      {children}
      {label && !tooltip && <span className="sr-only">{label}</span>}
    </Button>
  )

  if (!tooltip) return button

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="top" sideOffset={6} showArrow={false}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
