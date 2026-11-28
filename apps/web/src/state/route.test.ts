import { describe, expect, it } from 'vitest'
import {
  formatRoute,
  getReturnFromReview,
  getRoute,
  leaveReview,
  navigate,
  parseHash,
  resetRouteState,
} from './route.ts'

describe('route parsing and formatting', () => {
  it('parses chat, review, sources and empty hashes', () => {
    expect(parseHash('')).toEqual({ view: 'chat', threadId: null })
    expect(parseHash('#/chat')).toEqual({ view: 'chat', threadId: null })
    expect(parseHash('#/chat/abc-123')).toEqual({ view: 'chat', threadId: 'abc-123' })
    expect(parseHash('#/chat/a%20b/')).toEqual({ view: 'chat', threadId: 'a b' })
    expect(parseHash('#/review/q-1')).toEqual({ view: 'review', artifactId: 'q-1' })
    expect(parseHash('#/sources')).toEqual({ view: 'sources' })
    expect(parseHash('#/unknown')).toEqual({ view: 'chat', threadId: null })
  })

  it('formats routes back into hash strings', () => {
    expect(formatRoute({ view: 'chat', threadId: null })).toBe('#/chat')
    expect(formatRoute({ view: 'chat', threadId: 't1' })).toBe('#/chat/t1')
    expect(formatRoute({ view: 'review', artifactId: 'q1' })).toBe('#/review/q1')
    expect(formatRoute({ view: 'sources' })).toBe('#/sources')
  })

  it('remembers where Review should return to', () => {
    resetRouteState()
    navigate({ view: 'chat', threadId: 't42' })
    navigate({ view: 'review', artifactId: 'q9' })
    expect(getRoute()).toEqual({ view: 'review', artifactId: 'q9' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    // Moving to another review item preserves the pre-review chat destination.
    navigate({ view: 'review', artifactId: 'd3' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    leaveReview()
    expect(getRoute()).toEqual({ view: 'chat', threadId: 't42' })
  })
})
