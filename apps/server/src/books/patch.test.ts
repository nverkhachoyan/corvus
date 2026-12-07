import { describe, expect, it } from 'vitest'
import { applyOverrides, shiftFlags } from './patch.ts'

describe('applyOverrides and shiftFlags', () => {
  it('replaces whole lines only, in order, and counts what it misses', () => {
    const text = 'a\nfoo bar\nb\nfoo\n'
    const r = applyOverrides(text, [
      { oldText: 'foo', newText: 'FOO\nFOO' },
      { oldText: 'nope', newText: 'x' },
    ])
    expect(r.text).toBe('a\nfoo bar\nb\nFOO\nFOO\n')
    expect(r.edits).toEqual([{ line: 3, oldLines: 1, newLines: 2 }])
    expect(r.missed).toBe(1)
  })

  it('moves flags below a fix and drops flags on fixed text', () => {
    const f = (id: string, line: number | null) => ({
      id,
      chapter: '06',
      page: 1,
      pdf_page: 1,
      kind: 'k',
      reason: 'r',
      block: '',
      line,
      image: 'flags/page-001.png',
    })
    const out = shiftFlags(
      [f('above', 1), f('on', 3), f('below', 5), f('page', null)],
      [{ line: 3, oldLines: 1, newLines: 3 }],
    )
    expect(out.map((x) => [x.id, x.line])).toEqual([
      ['above', 1],
      ['below', 7],
      ['page', null],
    ])
  })
})
