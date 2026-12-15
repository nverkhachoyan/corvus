import { describe, expect, it } from 'vitest'
import {
  problemFromConsole,
  problemFromRequestFailure,
  problemFromResponse,
  stoppedAnswerProblem,
} from './e2e-smoke.logic.ts'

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

describe('problemFromRequestFailure', () => {
  const status = `${base}/api/notebooks/x/status`

  it('ignores requests a reload cancelled, in every engine', () => {
    expect(problemFromRequestFailure(base, status, 'net::ERR_ABORTED')).toBeNull()
    expect(problemFromRequestFailure(base, status, 'NS_BINDING_ABORTED')).toBeNull()
    expect(problemFromRequestFailure(base, status, 'cancelled')).toBeNull()
  })

  it('reports any other failure to the app server with its reason', () => {
    expect(problemFromRequestFailure(base, status, 'net::ERR_CONNECTION_REFUSED')).toEqual({
      kind: 'failed request',
      detail: '/api/notebooks/x/status (no response): net::ERR_CONNECTION_REFUSED',
    })
    expect(problemFromRequestFailure(base, status, undefined)?.detail).toBe(
      '/api/notebooks/x/status (no response)',
    )
    expect(problemFromRequestFailure(base, 'https://example.com/x', 'boom')).toBeNull()
  })
})

describe('stoppedAnswerProblem', () => {
  const partial = 'First the heron wades out'
  const detail = (running: boolean, last: unknown) => ({
    thread: { id: 't1', running },
    messages: [{ role: 'user', content: 'Walk me through it', events: [] }, last],
  })
  const answer = (content: string, status: string) => ({
    role: 'assistant',
    content,
    events: [
      { type: 'text', text: content },
      { type: 'done', status },
    ],
  })

  it('accepts a stored partial answer that ended as stopped, with no turn running', () => {
    expect(stoppedAnswerProblem(detail(false, answer(partial, 'interrupted')), partial)).toBeNull()
  })

  it('names what is wrong otherwise', () => {
    expect(stoppedAnswerProblem(detail(true, answer(partial, 'interrupted')), partial)).toMatch(
      /still lists a running turn/,
    )
    expect(
      stoppedAnswerProblem(detail(false, { role: 'user', content: 'x', events: [] }), partial),
    ).toMatch(/not stored/)
    expect(stoppedAnswerProblem(detail(false, answer('', 'interrupted')), partial)).toMatch(
      /lost its partial text/,
    )
    expect(stoppedAnswerProblem(detail(false, answer(partial, 'completed')), partial)).toMatch(
      /did not end as stopped/,
    )
    expect(stoppedAnswerProblem({ error: 'Thread not found' }, partial)).toMatch(/unexpected shape/)
  })
})
