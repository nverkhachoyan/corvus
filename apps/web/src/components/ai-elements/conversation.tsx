import { cn } from 'cn'
import { ArrowDownIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useCallback } from 'react'
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom'
import { Button } from '@/components/ui/button'

export type ConversationProps = ComponentProps<typeof StickToBottom>

export function Conversation({ className, ...props }: ConversationProps) {
  return (
    <StickToBottom
      className={cn('relative flex-1 min-h-0 overflow-hidden', className)}
      initial="instant"
      resize="instant"
      role="log"
      {...props}
    />
  )
}

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content>

export function ConversationContent({ className, ...props }: ConversationContentProps) {
  return <StickToBottom.Content className={cn('flex flex-col', className)} {...props} />
}

export type ConversationScrollButtonProps = ComponentProps<typeof Button>

export function ConversationScrollButton({ className, ...props }: ConversationScrollButtonProps) {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext()

  const handleScrollToBottom = useCallback(() => {
    void scrollToBottom()
  }, [scrollToBottom])

  if (isAtBottom) return null

  return (
    <Button
      className={cn(
        'absolute bottom-3 left-1/2 z-10 size-8 -translate-x-1/2 rounded-full border-border bg-card text-muted-foreground shadow-[var(--shadow-pop)] hover:text-foreground pointer-coarse:size-10',
        className,
      )}
      onClick={handleScrollToBottom}
      size="icon-sm"
      type="button"
      variant="outline"
      aria-label="Scroll to bottom"
      {...props}
    >
      <ArrowDownIcon className="size-4" aria-hidden="true" />
    </Button>
  )
}
