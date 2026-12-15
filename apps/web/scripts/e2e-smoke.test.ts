import { describe, expect, it } from 'vitest'
import { problemFromConsole, problemFromResponse } from './e2e-smoke.logic.ts'

const base = 'http://127.0.0.1:4555'

describe('problemFromConsole', () => {
  it('counts errors and warnings, not other messages', () => {
    expect(problemFromConsole('error', 'boom')).toEqual({ kind: 'console error', detail: 'boom' })
    expect(problemFromConsole('warning', 'careful')).toEqual({
      kind: 'console warning',
      detail: 'careful',
    })
    expect(problemFromConsole('log', 'hello')).toBeNull()
    expect(problemFromConsole('info', 'hello')).toBeNull()
  })
})

describe('problemFromResponse', () => {
  it('reports failed requests to the app server by path', () => {
    expect(problemFromResponse(base, `${base}/api/notebooks/x/status`, 500)).toEqual({
      kind: 'failed request',
      detail: '500 /api/notebooks/x/status',
    })
    expect(problemFromResponse(base, `${base}/assets/a.js`, 404)?.detail).toBe('404 /assets/a.js')
    expect(problemFromResponse(base, `${base}/api/events`, 0)?.detail).toBe(
      '/api/events (no response)',
    )
  })

  it('ignores successes and other hosts', () => {
    expect(problemFromResponse(base, `${base}/api/notebooks`, 200)).toBeNull()
    expect(problemFromResponse(base, `${base}/assets/a.js`, 304)).toBeNull()
    expect(problemFromResponse(base, 'https://example.com/x', 500)).toBeNull()
    expect(problemFromResponse(base, `${base}0/api`, 500)).toBeNull()
  })
})
