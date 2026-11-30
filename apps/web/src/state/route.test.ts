import { describe, expect, it } from 'vitest'
import { formatRoute, parseLines, routeFromMatch } from './route.ts'

describe('routeFromMatch', () => {
  it('maps chat, review and sources matches', () => {
    const chat = '/n/$notebookId/chat/{-$threadId}'
    expect(routeFromMatch(chat, {})).toEqual({ view: 'chat', threadId: null })
    expect(routeFromMatch(chat, { threadId: 'a b' })).toEqual({
      view: 'chat',
      threadId: 'a b',
    })
    expect(routeFromMatch('/n/$notebookId/review/$artifactId', { artifactId: 'q-1' })).toEqual({
      view: 'review',
      artifactId: 'q-1',
    })
    expect(routeFromMatch('/n/$notebookId/sources', {})).toEqual({ view: 'sources' })
  })

  it('treats routes outside a notebook view as a new chat', () => {
    expect(routeFromMatch('/', {})).toEqual({ view: 'chat', threadId: null })
    expect(routeFromMatch('/chat/{-$threadId}', { threadId: 't' })).toEqual({
      view: 'chat',
      threadId: null,
    })
    expect(routeFromMatch('/$', { _splat: 'library' })).toEqual({ view: 'chat', threadId: null })
    expect(routeFromMatch('__root__', {})).toEqual({ view: 'chat', threadId: null })
  })

  it('maps Reader matches: contents, a section, and cited lines', () => {
    const id = '/n/$notebookId/read/$guideId/{-$file}/{-$lines}'
    expect(routeFromMatch(id, { guideId: 'ch06-guide' })).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: null,
      lines: null,
    })
    expect(routeFromMatch(id, { guideId: 'g', file: '04-groups.md', lines: 'L12-20' })).toEqual({
      view: 'read',
      guideId: 'g',
      file: '04-groups.md',
      lines: { start: 12, end: 20 },
    })
    expect(routeFromMatch(id, { guideId: 'g', file: 'a.md', lines: 'nonsense' })).toMatchObject({
      file: 'a.md',
      lines: null,
    })
  })
})

describe('parseLines', () => {
  it('reads a line or a span and rejects reversed spans', () => {
    expect(parseLines('L9')).toEqual({ start: 9, end: 9 })
    expect(parseLines('L3-8')).toEqual({ start: 3, end: 8 })
    expect(parseLines('L9-3')).toBeNull()
    expect(parseLines('L0')).toBeNull()
  })
})

describe('formatRoute', () => {
  it('formats hrefs for every view', () => {
    expect(formatRoute({ view: 'chat', threadId: null }, 'nb')).toBe('#/n/nb/chat')
    expect(formatRoute({ view: 'chat', threadId: 't1' }, 'nb')).toBe('#/n/nb/chat/t1')
    expect(formatRoute({ view: 'review', artifactId: 'q1' }, 'nb')).toBe('#/n/nb/review/q1')
    expect(formatRoute({ view: 'sources' }, 'nb')).toBe('#/n/nb/sources')
    expect(formatRoute({ view: 'read', guideId: 'g', file: null, lines: null }, 'nb')).toBe(
      '#/n/nb/read/g',
    )
    expect(
      formatRoute({ view: 'read', guideId: 'g', file: 'a.md', lines: { start: 3, end: 3 } }, 'nb'),
    ).toBe('#/n/nb/read/g/a.md/L3')
    expect(
      formatRoute({ view: 'read', guideId: 'g', file: 'a.md', lines: { start: 3, end: 8 } }, 'nb'),
    ).toBe('#/n/nb/read/g/a.md/L3-8')
  })
})
