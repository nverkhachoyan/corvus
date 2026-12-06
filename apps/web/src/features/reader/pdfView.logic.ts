/**
 * Pure layout, canvas-capping, and pinch-zoom math for the pdf.js page viewer.
 *
 * iOS Safari caps canvas backing stores at ~16.7M pixels (4096×4096) and 4096px per edge;
 * exceeding that silently produces a blank canvas or crashes the tab. We cap backing-store
 * dimensions here while letting the CSS layout size grow freely for sharp zoomed text.
 */

export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
export const ZOOM_PRESET = 2.2
/** Slightly below iOS Safari's 16,777,216 px (4096×4096) canvas area limit. */
export const MAX_CANVAS_PIXELS = 16_000_000
export const MAX_CANVAS_DIM = 4096

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export type CanvasMetrics = {
  /** Viewport scale passed to pdf.js `page.getViewport({ scale })` and `--scale-factor`. */
  scale: number
  /** CSS layout width in px. */
  cssWidth: number
  /** CSS layout height in px. */
  cssHeight: number
  /** Backing-store width in device pixels, capped for iOS Safari. */
  canvasWidth: number
  /** Backing-store height in device pixels, capped for iOS Safari. */
  canvasHeight: number
  /** Ratio `canvasWidth / cssWidth`, passed as canvas transform `[outputScale, 0, 0, outputScale, 0, 0]`. */
  outputScale: number
}

/**
 * Compute CSS layout size and iOS-safe canvas backing-store dimensions for one PDF page.
 */
export function computeCanvasMetrics(input: {
  /** Unscaled (scale = 1) page width in PDF points. */
  pageWidth: number
  /** Unscaled (scale = 1) page height in PDF points. */
  pageHeight: number
  /** Available container width in CSS pixels (used to fit the page at zoom = 1). */
  containerWidth: number
  /** User zoom multiplier (1 = fit width, up to MAX_ZOOM). */
  zoom: number
  /** `window.devicePixelRatio`, clamped to >= 1. */
  dpr: number
  maxPixels?: number
  maxDim?: number
}): CanvasMetrics {
  const maxPixels = input.maxPixels ?? MAX_CANVAS_PIXELS
  const maxDim = input.maxDim ?? MAX_CANVAS_DIM
  const pageWidth = Math.max(1, input.pageWidth)
  const pageHeight = Math.max(1, input.pageHeight)
  const containerWidth = Math.max(1, input.containerWidth)
  const zoom = clampZoom(input.zoom)
  const dpr = Math.max(1, Number.isFinite(input.dpr) ? input.dpr : 1)

  const fitScale = containerWidth / pageWidth
  const scale = fitScale * zoom
  const cssWidth = pageWidth * scale
  const cssHeight = pageHeight * scale

  // Ideal backing-store scale is `scale * dpr`; clamp so neither dimension nor total area exceeds iOS limits.
  let pixelScale = scale * dpr
  const dimLimit = Math.min(maxDim / pageWidth, maxDim / pageHeight)
  const areaLimit = Math.sqrt(maxPixels / (pageWidth * pageHeight))
  pixelScale = Math.min(pixelScale, dimLimit, areaLimit)

  const canvasWidth = Math.max(1, Math.floor(pageWidth * pixelScale))
  const canvasHeight = Math.max(1, Math.floor(pageHeight * pixelScale))
  const outputScale = pixelScale / scale

  return {
    scale,
    cssWidth,
    cssHeight,
    canvasWidth,
    canvasHeight,
    outputScale,
  }
}

export type Point = { x: number; y: number }

export function touchDistance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function touchMidpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * Compute new scroll offsets after zooming around a viewport-relative focal point inside a scroll
 * container so the content under the user's fingers stays anchored.
 */
export function scrollForZoom(input: {
  scrollLeft: number
  scrollTop: number
  /** Focal point relative to the scroll container's top-left corner. */
  focalX: number
  focalY: number
  fromZoom: number
  toZoom: number
}): { scrollLeft: number; scrollTop: number } {
  const ratio = input.toZoom / Math.max(0.01, input.fromZoom)
  const contentX = input.scrollLeft + input.focalX
  const contentY = input.scrollTop + input.focalY
  return {
    scrollLeft: Math.max(0, contentX * ratio - input.focalX),
    scrollTop: Math.max(0, contentY * ratio - input.focalY),
  }
}
