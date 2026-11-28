import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { readStored, writeStored } from './storage.ts'

type UseResizableWidthOptions = {
  storageKey: string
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

function readInitialWidth(key: string, fallback: number, min: number, max: number): number {
  const raw = readStored(key)
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) return fallback
  return clamp(parsed, min, max)
}

export function useResizableWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  direction,
  getMaxWidth,
}: UseResizableWidthOptions) {
  const [width, setWidth] = useState(() =>
    readInitialWidth(storageKey, defaultWidth, minWidth, maxWidth),
  )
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
        setWidth(latestWidth)
      }

      const onEnd = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onEnd)
        window.removeEventListener('pointercancel', onEnd)
        setDragging(false)
        writeStored(storageKey, String(latestWidth))
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onEnd)
      window.addEventListener('pointercancel', onEnd)
    },
    [direction, effectiveMax, minWidth, storageKey],
  )

  const onDoubleClick = useCallback(() => {
    const reset = clamp(defaultWidth, minWidth, effectiveMax())
    setWidth(reset)
    writeStored(storageKey, String(reset))
  }, [defaultWidth, effectiveMax, minWidth, storageKey])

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
      setWidth(clamped)
      writeStored(storageKey, String(clamped))
    },
    [defaultWidth, direction, effectiveMax, minWidth, storageKey],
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
