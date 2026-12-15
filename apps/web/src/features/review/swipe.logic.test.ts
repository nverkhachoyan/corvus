import { describe, expect, it } from 'vitest'
import {
  IDLE,
  moveSwipe,
  startSwipe,
  swipeOffset,
  swipeSide,
  swipeThreshold,
} from './swipe.logic.ts'

describe('swipe', () => {
  it('waits out small movements, then locks to a horizontal drag', () => {
    let track = startSwipe(100, 100)
    track = moveSwipe(track, 105, 103)
    expect(track.phase).toBe('pending')
    expect(swipeOffset(track)).toBe(0)
    track = moveSwipe(track, 80, 104)
    expect(track.phase).toBe('dragging')
    expect(swipeOffset(track)).toBe(-20)
    track = moveSwipe(track, 100, 200)
    expect(swipeOffset(track)).toBe(0)
  })

  it('gives way to scrolling when the finger moves mostly up or down', () => {
    let track = startSwipe(100, 100)
    track = moveSwipe(track, 108, 130)
    expect(track.phase).toBe('scrolling')
    track = moveSwipe(track, 300, 130)
    expect(track.phase).toBe('scrolling')
    expect(swipeSide(track, 400)).toBeNull()
  })

  it('rates only once the drag passes the threshold, either way', () => {
    expect(swipeThreshold(200)).toBe(72)
    expect(swipeThreshold(600)).toBe(180)
    const start = startSwipe(300, 100)
    expect(swipeSide(moveSwipe(start, 200, 100), 600)).toBeNull()
    expect(swipeSide(moveSwipe(start, 110, 100), 600)).toBe('left')
    expect(swipeSide(moveSwipe(start, 490, 100), 600)).toBe('right')
    expect(swipeSide(IDLE, 600)).toBeNull()
  })
})
