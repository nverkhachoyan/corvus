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
  const width = useRef(0)
  const swiped = useRef(false)
  if (!enabled) return { 'data-swipe': undefined }

  const side = swipeSide(track, width.current)
  const offset = swipeOffset(track)
  return {
    onPointerDown(event) {
      if (event.pointerType === 'mouse' || !event.isPrimary) return
      width.current = event.currentTarget.getBoundingClientRect().width
      swiped.current = false
      setTrack(startSwipe(event.clientX, event.clientY))
    },
    onPointerMove(event) {
      if (track.phase === 'idle' || track.phase === 'scrolling') return
      const next = moveSwipe(track, event.clientX, event.clientY)
      if (next.phase === 'dragging' && track.phase === 'pending') {
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      setTrack(next)
    },
    onPointerUp(event) {
      const end = moveSwipe(track, event.clientX, event.clientY)
      const chosen = swipeSide(end, width.current)
      swiped.current = end.phase === 'dragging'
      setTrack(IDLE)
      if (chosen) onSwipe(chosen)
    },
    onPointerCancel() {
      setTrack(IDLE)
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
