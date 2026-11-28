import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

type UseResizableWidthOptions = {
  width: number
  onWidthChange: (width: number, persist: boolean) => void
  defaultWidth: number
  minWidth: number
  maxWidth: number
  /** 'right' grows when dragging right (left rail); 'left' grows when dragging left (right panel). */
  direction: 'left' | 'right'
  /** Optional dynamic cap (e.g. to preserve space for the main pane). */
  getMaxWidth?: () => number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function useResizableWidth({
  width,
  onWidthChange,
  defaultWidth,
  minWidth,
  maxWidth,
  direction,
  getMaxWidth,
}: UseResizableWidthOptions) {
  const [dragging, setDragging] = useState(false)
  const widthRef = useRef(width)
  widthRef.current = width

  const effectiveMax = useCallback(
    () => (getMaxWidth ? Math.min(maxWidth, getMaxWidth()) : maxWidth),
    [maxWidth, getMaxWidth],
  )

  useEffect(() => {
    if (!dragging) return
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }
  }, [dragging])

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLHRElement>) => {
      if (event.button !== 0) return
      event.preventDefault()

      const startX = event.clientX
      const startWidth = clamp(widthRef.current, minWidth, effectiveMax())
      let latestWidth = startWidth
      setDragging(true)

      const onMove = (moveEvent: globalThis.PointerEvent) => {
        const delta =
          direction === 'right' ? moveEvent.clientX - startX : startX - moveEvent.clientX
        latestWidth = Math.round(clamp(startWidth + delta, minWidth, effectiveMax()))
        onWidthChange(latestWidth, false)
      }

      const onEnd = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onEnd)
        window.removeEventListener('pointercancel', onEnd)
        setDragging(false)
        onWidthChange(latestWidth, true)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onEnd)
      window.addEventListener('pointercancel', onEnd)
    },
    [direction, effectiveMax, minWidth, onWidthChange],
  )

  const onDoubleClick = useCallback(() => {
    const reset = clamp(defaultWidth, minWidth, effectiveMax())
    onWidthChange(reset, true)
  }, [defaultWidth, effectiveMax, minWidth, onWidthChange])

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLHRElement>) => {
      const step = event.shiftKey ? 48 : 16
      let next: number | null = null
      if (event.key === 'ArrowLeft') {
        next = widthRef.current + (direction === 'right' ? -step : step)
      } else if (event.key === 'ArrowRight') {
        next = widthRef.current + (direction === 'right' ? step : -step)
      } else if (event.key === 'Home') {
        next = defaultWidth
      }
      if (next === null) return
      event.preventDefault()
      const clamped = Math.round(clamp(next, minWidth, effectiveMax()))
      onWidthChange(clamped, true)
    },
    [defaultWidth, direction, effectiveMax, minWidth, onWidthChange],
  )

  return {
    width,
    dragging,
    handleProps: {
      tabIndex: 0,
      'aria-orientation': 'vertical' as const,
      'aria-valuemin': minWidth,
      'aria-valuemax': maxWidth,
      'aria-valuenow': width,
      'aria-valuetext': `${width} pixels`,
      onPointerDown,
      onDoubleClick,
      onKeyDown,
    },
  }
}
