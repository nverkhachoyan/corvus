// iOS Safari caps canvas backing stores at 4096px/edge and ~16.7M px (exceeding silently blanks or crashes).
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
export const ZOOM_PRESET = 2.2
export const MAX_CANVAS_PIXELS = 16_000_000
export const MAX_CANVAS_DIM = 4096

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export type CanvasMetrics = {
  scale: number
  cssWidth: number
  cssHeight: number
  canvasWidth: number
  canvasHeight: number
  outputScale: number
}

export function computeCanvasMetrics(input: {
  pageWidth: number
  pageHeight: number
  containerWidth: number
  zoom: number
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

export function scrollForZoom(input: {
  scrollLeft: number
  scrollTop: number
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
