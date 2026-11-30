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
    const id = '/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}'
    expect(routeFromMatch(id, { bookId: 'ch06-guide' })).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: null,
      lines: null,
    })
    expect(routeFromMatch(id, { bookId: 'g', chapter: '04-groups.md', section: 'L12-20' })).toEqual(
      {
        view: 'read',
        guideId: 'g',
        file: '04-groups.md',
        lines: { start: 12, end: 20 },
      },
    )
    expect(routeFromMatch(id, { bookId: 'g', chapter: 'a.md', section: 'nonsense' })).toMatchObject(
      {
        file: 'a.md',
        lines: null,
      },
    )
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

describe('the Reader route on a book', () => {
  const read = '/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}'

  it('reads a chapter, a section and a block or lines', () => {
    expect(routeFromMatch(read, { bookId: 'b', chapter: 'ch06' })).toEqual({
      view: 'book',
      bookId: 'b',
      chapter: 'ch06',
      section: null,
      at: null,
    })
    expect(
      routeFromMatch(read, { bookId: 'b', chapter: 'ch06', section: 'disks', at: 'b7f3a2c' }),
    ).toMatchObject({ section: 'disks', at: { block: 'b7f3a2c' } })
    expect(
      routeFromMatch(read, { bookId: 'b', chapter: 'ch06', section: 'disks', at: 'L3-9' }),
    ).toMatchObject({ at: { lines: { start: 3, end: 9 } } })
    expect(
      routeFromMatch(read, { bookId: 'b', chapter: 'ch06', section: 'disks', at: 'nope' }),
    ).toMatchObject({ at: null })
  })

  it('still reads a guide until guides go', () => {
    expect(routeFromMatch(read, { bookId: 'g', chapter: '01-a.md', section: 'L2' })).toEqual({
      view: 'read',
      guideId: 'g',
      file: '01-a.md',
      lines: { start: 2, end: 2 },
    })
  })

  it('formats book hrefs', () => {
    const base = { view: 'book', bookId: 'b', chapter: 'ch06', section: 'disks' } as const
    expect(formatRoute({ ...base, at: { block: 'b7f3a2c' } }, 'nb')).toBe(
      '#/n/nb/read/b/ch06/disks/b7f3a2c',
    )
    expect(formatRoute({ ...base, at: { lines: { start: 4, end: 4 } } }, 'nb')).toBe(
      '#/n/nb/read/b/ch06/disks/L4',
    )
    expect(formatRoute({ ...base, section: null, at: null }, 'nb')).toBe('#/n/nb/read/b/ch06')
  })
})
