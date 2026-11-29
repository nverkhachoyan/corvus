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

  it('parses and formats Reader routes: contents, a section, and cited lines', () => {
    expect(parseHash('#/read/ch06-guide')).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: null,
      lines: null,
    })
    expect(parseHash('#/read/ch06-guide/04-groups.md/L12-20')).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: '04-groups.md',
      lines: { start: 12, end: 20 },
    })
    expect(parseHash('#/read/g/a.md/L9')).toMatchObject({ lines: { start: 9, end: 9 } })
    expect(parseHash('#/read/g/a.md/L9-3')).toMatchObject({ lines: null })
    expect(parseHash('#/read/g/a.md/nonsense')).toMatchObject({ file: 'a.md', lines: null })
    expect(formatRoute({ view: 'read', guideId: 'g', file: null, lines: null })).toBe('#/read/g')
    expect(
      formatRoute({ view: 'read', guideId: 'g', file: 'a.md', lines: { start: 3, end: 3 } }),
    ).toBe('#/read/g/a.md/L3')
    expect(
      formatRoute({ view: 'read', guideId: 'g', file: 'a.md', lines: { start: 3, end: 8 } }),
    ).toBe('#/read/g/a.md/L3-8')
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
