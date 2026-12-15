import { type CSSProperties, type MouseEvent, type PointerEvent, useRef, useState } from 'react'
import {
  IDLE,
  moveSwipe,
  type SwipeSide,
  type SwipeTrack,
  startSwipe,
  swipeOffset,
  swipeSide,
} from './swipe.logic.ts'

type SwipeProps = {
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void
  onPointerMove?: (event: PointerEvent<HTMLElement>) => void
  onPointerUp?: (event: PointerEvent<HTMLElement>) => void
  onPointerCancel?: () => void
  onClickCapture?: (event: MouseEvent<HTMLElement>) => void
  style?: CSSProperties
  'data-swipe'?: string
  'data-swipe-label'?: string
}

/**
 * Props for a revealed flashcard that a touch or pen drag left or right rates; the mouse keeps
 * the buttons. A drag that ends short of the threshold snaps back.
 */
export function useSwipeToRate({
  enabled,
  labels,
  onSwipe,
}: {
  enabled: boolean
  labels: Record<SwipeSide, string>
  onSwipe: (side: SwipeSide) => void
}): SwipeProps {
  const [track, setTrack] = useState<SwipeTrack>(IDLE)
  // The handlers read the gesture from a ref: pointer events can outrun React's renders.
  const live = useRef<SwipeTrack>(IDLE)
  const width = useRef(0)
  const swiped = useRef(false)
  if (!enabled) return { 'data-swipe': undefined }

  function update(next: SwipeTrack): void {
    live.current = next
    setTrack(next)
  }

  const side = swipeSide(track, width.current)
  const offset = swipeOffset(track)
  return {
    onPointerDown(event) {
      if (event.pointerType === 'mouse' || !event.isPrimary) return
      width.current = event.currentTarget.getBoundingClientRect().width
      swiped.current = false
      update(startSwipe(event.clientX, event.clientY))
    },
    onPointerMove(event) {
      const current = live.current
      if (current.phase === 'idle' || current.phase === 'scrolling') return
      const next = moveSwipe(current, event.clientX, event.clientY)
      if (next.phase === 'dragging' && current.phase === 'pending') {
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      update(next)
    },
    onPointerUp(event) {
      const current = live.current
      if (current.phase === 'idle') return
      const end = moveSwipe(current, event.clientX, event.clientY)
      const chosen = swipeSide(end, width.current)
      swiped.current = end.phase === 'dragging'
      update(IDLE)
      if (chosen) onSwipe(chosen)
    },
    onPointerCancel() {
      update(IDLE)
    },
    onClickCapture(event) {
      if (!swiped.current) return
      swiped.current = false
      event.preventDefault()
      event.stopPropagation()
    },
    style: offset === 0 ? undefined : ({ '--swipe-x': `${offset}px` } as CSSProperties),
    'data-swipe': track.phase === 'dragging' ? (side ?? 'drag') : 'ready',
    'data-swipe-label': side ? labels[side] : undefined,
  }
}
