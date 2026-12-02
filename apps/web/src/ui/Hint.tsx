import type { ReactElement } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

type HintProps = {
  label?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  children: ReactElement
}

/** Fast, keyboard-accessible tooltip backed by shadcn/ui (Base UI) Tooltip. */
export function Hint({ label, side = 'top', align = 'center', children }: HintProps) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side} align={align} sideOffset={6} showArrow={false}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
