export type SwipeSide = 'left' | 'right'

/** Movement before a drag counts as horizontal or gives way to scrolling. */
const SWIPE_SLOP_PX = 10
const MIN_THRESHOLD_PX = 72
const THRESHOLD_SHARE = 0.3

export type SwipeTrack =
  | { phase: 'idle' }
  | { phase: 'pending'; x: number; y: number }
  | { phase: 'dragging'; x: number; y: number; dx: number }
  | { phase: 'scrolling' }

export const IDLE: SwipeTrack = { phase: 'idle' }

export function swipeThreshold(width: number): number {
  return Math.max(MIN_THRESHOLD_PX, width * THRESHOLD_SHARE)
}

export function startSwipe(x: number, y: number): SwipeTrack {
  return { phase: 'pending', x, y }
}

/** Locks to a horizontal drag or to scrolling once the finger has moved past the slop. */
export function moveSwipe(track: SwipeTrack, x: number, y: number): SwipeTrack {
  if (track.phase === 'idle' || track.phase === 'scrolling') return track
  const dx = x - track.x
  if (track.phase === 'dragging') return { ...track, dx }
  const dy = y - track.y
  if (Math.abs(dx) < SWIPE_SLOP_PX && Math.abs(dy) < SWIPE_SLOP_PX) return track
  return Math.abs(dx) > Math.abs(dy) ? { ...track, phase: 'dragging', dx } : { phase: 'scrolling' }
}

/** The side a release would rate, or null when the drag hasn't passed the threshold. */
export function swipeSide(track: SwipeTrack, width: number): SwipeSide | null {
  if (track.phase !== 'dragging') return null
  if (Math.abs(track.dx) < swipeThreshold(width)) return null
  return track.dx < 0 ? 'left' : 'right'
}

export function swipeOffset(track: SwipeTrack): number {
  return track.phase === 'dragging' ? track.dx : 0
}
