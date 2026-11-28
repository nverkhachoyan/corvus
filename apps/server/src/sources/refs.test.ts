import { describe, expect, it } from 'vitest'
import { formatRef, parseRef } from './refs.ts'

describe('refs', () => {
  it('round-trips refs with no range, multi-line range, and single-line range', () => {
    const cases = [
      {
        text: 'notes:linking-cheatsheet.md',
        ref: { sourceId: 'notes', path: 'linking-cheatsheet.md' },
      },
      {
        text: 'sysprog:exercises/chapter05/last-buffered/last.c#L40-72',
        ref: {
          sourceId: 'sysprog',
          path: 'exercises/chapter05/last-buffered/last.c',
          range: { start: 40, end: 72 },
        },
      },
      {
        text: 'src-1:a/b.ts#L7',
        ref: { sourceId: 'src-1', path: 'a/b.ts', range: { start: 7, end: 7 } },
      },
    ]

    for (const { text, ref } of cases) {
      const parsed = parseRef(text)
      expect(parsed).toEqual(ref)
      expect(formatRef(parsed)).toBe(text)
    }
  })

  it('parses #L<n>-<n> as a single-line range and normalizes on format', () => {
    const parsed = parseRef('sysprog:main.c#L12-12')
    expect(parsed).toEqual({
      sourceId: 'sysprog',
      path: 'main.c',
      range: { start: 12, end: 12 },
    })
    expect(formatRef(parsed)).toBe('sysprog:main.c#L12')
  })

  it('allows single-character sourceIds and paths with colons', () => {
    const parsed = parseRef('a:dir/file:v2.txt#L1-2')
    expect(parsed).toEqual({
      sourceId: 'a',
      path: 'dir/file:v2.txt',
      range: { start: 1, end: 2 },
    })
    expect(formatRef(parsed)).toBe('a:dir/file:v2.txt#L1-2')
  })

  it('throws on malformed inputs', () => {
    const badInputs = [
      '',
      'no-colon',
      ':path.md',
      'Upper:path.md',
      '-leading-hyphen:path.md',
      'under_score:path.md',
      'src:',
      'src:#L1',
      'src:#L1-2',
      'src:file.c#',
      'src:file.c#bad',
      'src:file.c#L0',
      'src:file.c#L0-5',
      'src:file.c#L1-0',
      'src:file.c#L-1-5',
      'src:file.c#L10-5',
      'src:file.c#L01-02',
      'src:file.c#L1-2-3',
      'src:file.c#L1-2#L3',
    ]

    for (const input of badInputs) {
      expect(() => parseRef(input), `expected "${input}" to throw`).toThrow()
    }
  })

  it('throws when formatting invalid Ref objects', () => {
    expect(() => formatRef({ sourceId: 'Bad', path: 'a.txt' })).toThrow()
    expect(() => formatRef({ sourceId: 'ok', path: '' })).toThrow()
    expect(() => formatRef({ sourceId: 'ok', path: 'a#b' })).toThrow()
    expect(() =>
      formatRef({ sourceId: 'ok', path: 'a.txt', range: { start: 0, end: 1 } }),
    ).toThrow()
    expect(() =>
      formatRef({ sourceId: 'ok', path: 'a.txt', range: { start: 5, end: 2 } }),
    ).toThrow()
  })
})

describe('parseRef leniency', () => {
  it('accepts GitHub-style #L10-L20 and normalizes on format', () => {
    const ref = parseRef('s:a/b.c#L10-L20')
    expect(ref.range).toEqual({ start: 10, end: 20 })
    expect(formatRef(ref)).toBe('s:a/b.c#L10-20')
  })
})
