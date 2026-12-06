import './pdf-page-view.css'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  type CanvasMetrics,
  clampZoom,
  computeCanvasMetrics,
  scrollForZoom,
  touchDistance,
  touchMidpoint,
} from './pdfView.logic.ts'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const MAX_CACHED_DOCS = 2
type CachedDoc = {
  task: pdfjs.PDFDocumentLoadingTask
  promise: Promise<pdfjs.PDFDocumentProxy>
}
const documentCache = new Map<string, CachedDoc>()

function loadPdfDocument(url: string): Promise<pdfjs.PDFDocumentProxy> {
  const cached = documentCache.get(url)
  if (cached) return cached.promise
  const task = pdfjs.getDocument({
    url,
    // Fetch only the byte ranges pdf.js needs for the requested page instead of the whole PDF.
    disableAutoFetch: true,
    disableStream: false,
  })
  const promise = task.promise.catch((err: unknown) => {
    if (documentCache.get(url)?.promise === promise) documentCache.delete(url)
    throw err
  })
  documentCache.set(url, { task, promise })
  if (documentCache.size > MAX_CACHED_DOCS) {
    const oldestKey = documentCache.keys().next().value
    if (oldestKey && oldestKey !== url) {
      const oldest = documentCache.get(oldestKey)
      documentCache.delete(oldestKey)
      void oldest?.task.destroy().catch(() => {})
    }
  }
  return promise
}

/** Destroy and clear cached PDF documents (used by tests). */
export async function clearPdfDocumentCache(): Promise<void> {
  const entries = [...documentCache.values()]
  documentCache.clear()
  await Promise.all(entries.map((entry) => entry.task.destroy().catch(() => {})))
}

type PinchState = {
  startDistance: number
  startZoom: number
  lastZoom: number
  focalX: number
  focalY: number
}

type PendingScroll = {
  focalX: number
  focalY: number
  fromZoom: number
  toZoom: number
}

/**
 * Lazy-loaded pdf.js viewer for one or more pages of a book's original PDF.
 * Draws each page onto an iOS-safe canvas with a selectable text layer and supports
 * 2-finger pinch zoom (and Ctrl+wheel) that redraws crisply at the new scale.
 */
export default function PdfPagesView({
  url,
  pages,
  zoom,
  onZoomChange,
  maxBaseWidth,
  className,
}: {
  url: string
  pages: readonly number[]
  zoom: number
  onZoomChange: (zoom: number) => void
  /** Cap the fit-width base size (e.g. 720px in the page dialog). */
  maxBaseWidth?: number
  className?: string
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [containerWidth, setContainerWidth] = useState<number>(0)
  const [previewScale, setPreviewScale] = useState<number>(1)

  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const onZoomChangeRef = useRef(onZoomChange)
  onZoomChangeRef.current = onZoomChange
  const pinchRef = useRef<PinchState | null>(null)
  const pendingScrollRef = useRef<PendingScroll | null>(null)
  const wheelTargetRef = useRef<number | null>(null)
  const wheelTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    setDoc(null)
    setError(null)
    loadPdfDocument(url)
      .then((loaded) => {
        if (!cancelled) setDoc(loaded)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load the PDF')
        }
      })
    return () => {
      cancelled = true
    }
  }, [url])

  // Measure available width inside the scroll container so zoom=1 fits cleanly.
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      const style = getComputedStyle(el)
      const padX =
        Number.parseFloat(style.paddingLeft || '0') + Number.parseFloat(style.paddingRight || '0')
      const inner = Math.max(120, el.clientWidth - padX)
      const capped = maxBaseWidth ? Math.min(inner, maxBaseWidth) : inner
      setContainerWidth((prev) => (Math.abs(prev - capped) >= 1 ? capped : prev))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [maxBaseWidth])

  // Keep the pinched focal point anchored when the committed zoom updates layout.
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current
    const el = viewportRef.current
    if (!pending || !el || pending.toZoom !== zoom) return
    pendingScrollRef.current = null
    const next = scrollForZoom({
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      focalX: pending.focalX,
      focalY: pending.focalY,
      fromZoom: pending.fromZoom,
      toZoom: pending.toZoom,
    })
    el.scrollLeft = next.scrollLeft
    el.scrollTop = next.scrollTop
  }, [zoom])

  // Two-finger pinch zoom (mobile) and Ctrl+wheel zoom (desktop trackpad/mouse).
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      const a = e.touches.item(0)
      const b = e.touches.item(1)
      if (!a || !b) return
      const dist = touchDistance({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
      if (dist <= 0) return
      const rect = el.getBoundingClientRect()
      const mid = touchMidpoint({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
      pinchRef.current = {
        startDistance: dist,
        startZoom: zoomRef.current,
        lastZoom: zoomRef.current,
        focalX: mid.x - rect.left,
        focalY: mid.y - rect.top,
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      const pinch = pinchRef.current
      if (!pinch || e.touches.length !== 2) return
      const a = e.touches.item(0)
      const b = e.touches.item(1)
      if (!a || !b) return
      e.preventDefault()
      const dist = touchDistance({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
      const liveZoom = clampZoom(pinch.startZoom * (dist / pinch.startDistance))
      pinch.lastZoom = liveZoom
      setPreviewScale(liveZoom / zoomRef.current)
    }

    const finishPinch = (e: TouchEvent) => {
      const pinch = pinchRef.current
      if (!pinch || e.touches.length >= 2) return
      pinchRef.current = null
      setPreviewScale(1)
      const nextZoom = Math.round(pinch.lastZoom * 100) / 100
      if (Math.abs(nextZoom - zoomRef.current) >= 0.02) {
        pendingScrollRef.current = {
          focalX: pinch.focalX,
          focalY: pinch.focalY,
          fromZoom: zoomRef.current,
          toZoom: nextZoom,
        }
        onZoomChangeRef.current(nextZoom)
      }
    }

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const focalX = e.clientX - rect.left
      const focalY = e.clientY - rect.top
      const current = wheelTargetRef.current ?? zoomRef.current
      const next = clampZoom(current * Math.exp(-e.deltaY * 0.005))
      wheelTargetRef.current = next
      setPreviewScale(next / zoomRef.current)
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = window.setTimeout(() => {
        wheelTimerRef.current = null
        const committed = Math.round((wheelTargetRef.current ?? zoomRef.current) * 100) / 100
        wheelTargetRef.current = null
        setPreviewScale(1)
        if (Math.abs(committed - zoomRef.current) >= 0.02) {
          pendingScrollRef.current = {
            focalX,
            focalY,
            fromZoom: zoomRef.current,
            toZoom: committed,
          }
          onZoomChangeRef.current(committed)
        }
      }, 120)
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', finishPinch, { passive: true })
    el.addEventListener('touchcancel', finishPinch, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', finishPinch)
      el.removeEventListener('touchcancel', finishPinch)
      el.removeEventListener('wheel', onWheel)
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
    }
  }, [])

  const stackStyle: CSSProperties | undefined =
    previewScale !== 1 ? { transform: `scale(${previewScale})` } : undefined

  return (
    <div
      ref={viewportRef}
      className={className ? `pdf-pages-viewport ${className}` : 'pdf-pages-viewport'}
      data-pdf-zoom={String(zoom)}
    >
      {error ? (
        <StateLine className="pdf-page-status" error>
          {error}
        </StateLine>
      ) : !doc || containerWidth === 0 ? (
        <StateLine className="pdf-page-status">Loading PDF…</StateLine>
      ) : (
        <div className="pdf-pages-stack" style={stackStyle}>
          {pages.map((pageNum) => (
            <PdfPageCanvas
              key={pageNum}
              doc={doc}
              pageNumber={pageNum}
              containerWidth={containerWidth}
              zoom={zoom}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function PdfPageCanvas({
  doc,
  pageNumber,
  containerWidth,
  zoom,
}: {
  doc: pdfjs.PDFDocumentProxy
  pageNumber: number
  containerWidth: number
  zoom: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const [metrics, setMetrics] = useState<CanvasMetrics | null>(null)
  const [pageError, setPageError] = useState<string | null>(null)
  const [renderedScale, setRenderedScale] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    let renderTask: pdfjs.RenderTask | null = null
    let textLayer: pdfjs.TextLayer | null = null

    async function draw(): Promise<void> {
      setPageError(null)
      const page = await doc.getPage(pageNumber)
      if (cancelled) return

      const base = page.getViewport({ scale: 1 })
      const next = computeCanvasMetrics({
        pageWidth: base.width,
        pageHeight: base.height,
        containerWidth,
        zoom,
        dpr: window.devicePixelRatio || 1,
      })
      setMetrics(next)

      const viewport = page.getViewport({ scale: next.scale })
      const canvas = canvasRef.current
      const textLayerEl = textLayerRef.current
      if (!canvas || !textLayerEl || cancelled) return

      canvas.width = next.canvasWidth
      canvas.height = next.canvasHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const transform =
        next.outputScale !== 1 ? [next.outputScale, 0, 0, next.outputScale, 0, 0] : undefined

      renderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform,
      })

      const textContentPromise = page.getTextContent()
      await renderTask.promise
      if (cancelled) return

      const textContent = await textContentPromise
      if (cancelled) return

      textLayerEl.replaceChildren()
      textLayer = new pdfjs.TextLayer({
        textContentSource: textContent,
        container: textLayerEl,
        viewport,
      })
      await textLayer.render()
      if (!cancelled) {
        setRenderedScale(next.scale)
      }
    }

    draw().catch((err: unknown) => {
      if (cancelled) return
      if (err instanceof Error && err.name === 'RenderingCancelledException') return
      setPageError(err instanceof Error ? err.message : `Could not render page ${pageNumber}`)
    })

    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
    }
  }, [doc, pageNumber, containerWidth, zoom])

  if (pageError) {
    return (
      <StateLine className="pdf-page-status" error>
        {pageError}
      </StateLine>
    )
  }

  const frameStyle = metrics
    ? ({
        width: `${metrics.cssWidth}px`,
        height: `${metrics.cssHeight}px`,
        '--scale-factor': String(metrics.scale),
      } as CSSProperties)
    : undefined

  return (
    <div
      className="pdf-page-frame"
      style={frameStyle}
      data-pdf-page={String(pageNumber)}
      data-rendered={renderedScale !== null ? 'true' : undefined}
    >
      <canvas ref={canvasRef} className="pdf-page-canvas" aria-label={`PDF page ${pageNumber}`} />
      <div ref={textLayerRef} className="textLayer" />
    </div>
  )
}
