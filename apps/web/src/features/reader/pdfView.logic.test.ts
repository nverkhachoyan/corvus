import { describe, expect, it } from 'vitest'
import {
  clampZoom,
  computeCanvasMetrics,
  MAX_CANVAS_DIM,
  MAX_CANVAS_PIXELS,
  MAX_ZOOM,
  MIN_ZOOM,
  scrollForZoom,
  touchDistance,
  touchMidpoint,
} from './pdfView.logic.ts'

describe('pdfView.logic', () => {
  it('clamps zoom to [MIN_ZOOM, MAX_ZOOM] and recovers from non-finite values', () => {
    expect(clampZoom(0.2)).toBe(MIN_ZOOM)
    expect(clampZoom(1)).toBe(1)
    expect(clampZoom(2.5)).toBe(2.5)
    expect(clampZoom(99)).toBe(MAX_ZOOM)
    expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM)
  })

  it('fits a standard US Letter page to container width at zoom 1', () => {
    const m = computeCanvasMetrics({
      pageWidth: 612,
      pageHeight: 792,
      containerWidth: 366,
      zoom: 1,
      dpr: 2,
    })
    expect(m.cssWidth).toBeCloseTo(366, 2)
    expect(m.cssHeight).toBeCloseTo(366 * (792 / 612), 2)
    expect(m.canvasWidth).toBe(Math.floor(366 * 2))
    expect(m.canvasHeight).toBe(Math.floor(366 * (792 / 612) * 2))
    expect(m.outputScale).toBeCloseTo(2, 4)
  })

  it('caps canvas dimensions and pixel area under iOS Safari limits on high-DPR zoom', () => {
    const m = computeCanvasMetrics({
      pageWidth: 612,
      pageHeight: 792,
      containerWidth: 720,
      zoom: 4,
      dpr: 3,
    })
    expect(m.cssWidth).toBeCloseTo(2880, 2)
    expect(m.canvasWidth).toBeLessThanOrEqual(MAX_CANVAS_DIM)
    expect(m.canvasHeight).toBeLessThanOrEqual(MAX_CANVAS_DIM)
    expect(m.canvasWidth * m.canvasHeight).toBeLessThanOrEqual(MAX_CANVAS_PIXELS)
    // Output scale drops below dpr to stay within the cap while CSS layout stays zoomed.
    expect(m.outputScale).toBeLessThan(3)
    expect(m.outputScale).toBeGreaterThan(0)
  })

  it('computes pinch distance, midpoint, and focal-point scroll preservation', () => {
    expect(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(touchMidpoint({ x: 10, y: 20 }, { x: 30, y: 60 })).toEqual({ x: 20, y: 40 })
    const next = scrollForZoom({
      scrollLeft: 50,
      scrollTop: 100,
      focalX: 150,
      focalY: 200,
      fromZoom: 1,
      toZoom: 2,
    })
    // Content point (200, 300) moves to (400, 600), so scroll becomes (250, 400).
    expect(next).toEqual({ scrollLeft: 250, scrollTop: 400 })
  })
})
