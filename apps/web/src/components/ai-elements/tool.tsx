import { cn } from 'cn'
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  WrenchIcon,
  XCircleIcon,
} from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

export type ToolState = 'running' | 'completed' | 'error'

export type ToolProps = ComponentProps<typeof Collapsible>

export function Tool({ className, ...props }: ToolProps) {
  return (
    <Collapsible
      data-slot="tool"
      className={cn('not-prose w-full rounded-md border border-border bg-card', className)}
      {...props}
    />
  )
}

export type ToolHeaderProps = {
  title: ReactNode
  state: ToolState
  /** Shown before the title; a wrench by default. */
  icon?: ReactNode
  /** Set the title in the mono face, as a raw tool name reads best. */
  mono?: boolean
  /** False when there is nothing to expand, which hides the chevron. */
  expandable?: boolean
  className?: string
}

const STATE_META: Record<
  ToolState,
  { label: string; icon: typeof CircleDashedIcon; tone: string }
> = {
  running: {
    label: 'Running',
    icon: CircleDashedIcon,
    tone: 'text-muted-foreground',
  },
  completed: {
    label: 'Done',
    icon: CheckCircle2Icon,
    tone: 'text-[var(--success)]',
  },
  error: {
    label: 'Error',
    icon: XCircleIcon,
    tone: 'text-destructive',
  },
}

export function ToolHeader({
  title,
  state,
  icon,
  mono = true,
  expandable = true,
  className,
}: ToolHeaderProps) {
  const { label, icon: StatusIcon, tone } = STATE_META[state]
  return (
    <CollapsibleTrigger
      className={cn(
        'group/tool flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-muted/60',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {icon ?? (
          <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
        <span className={cn('truncate text-foreground', mono && 'font-mono')}>{title}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-[11px] font-normal">
          <StatusIcon
            className={cn('size-3', tone, state === 'running' && 'animate-spin')}
            aria-hidden="true"
          />
          <span>{label}</span>
        </Badge>
        <ChevronDownIcon
          className={cn(
            'size-3.5 text-muted-foreground transition-transform group-data-[panel-open]/tool:rotate-180',
            !expandable && 'invisible',
          )}
          aria-hidden="true"
        />
      </span>
    </CollapsibleTrigger>
  )
}

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>

export function ToolContent({ className, ...props }: ToolContentProps) {
  return (
    <CollapsibleContent
      data-slot="tool-content"
      className={cn('border-t border-border px-3 py-2 text-sm', className)}
      {...props}
    />
  )
}

export type ToolInputProps = ComponentProps<'div'> & {
  input: unknown
}

export function ToolInput({ className, input, ...props }: ToolInputProps) {
  const formatted = typeof input === 'string' ? input : JSON.stringify(input, null, 2)
  return (
    <div className={cn('space-y-1', className)} {...props}>
      <div className="text-[11px] font-medium text-muted-foreground">Parameters</div>
      <pre className="mono max-h-48 overflow-auto rounded bg-muted/60 p-2 text-[11px] text-foreground">
        {formatted}
      </pre>
    </div>
  )
}
