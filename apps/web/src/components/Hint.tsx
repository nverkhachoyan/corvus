import { Tooltip } from '@base-ui/react/tooltip'
import type { ReactElement } from 'react'

type HintProps = {
  label?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  children: ReactElement
}

/** Fast, keyboard-accessible tooltip backed by Base UI Tooltip. */
export function Hint({ label, side = 'top', align = 'center', children }: HintProps) {
  if (!label) return children
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} align={align} sideOffset={6} className="tooltip-positioner">
          <Tooltip.Popup className="tooltip-popup">{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
