import { describe, expect, it } from 'vitest'
import { lineDiff } from './lineDiff.logic.ts'

describe('lineDiff', () => {
  it('diffs lines, keeping one line of context around each change', () => {
    expect(lineDiff('a\nb\nc\nd\ne\nf\ng\n', 'a\nB\nc\nd\ne\nf\nG\n')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: '…' },
      { kind: 'same', text: 'f' },
      { kind: 'del', text: 'g' },
      { kind: 'add', text: 'G' },
    ])
    expect(lineDiff('same\n', 'same')).toEqual([])
    expect(lineDiff('x', 'x\ny', 0)).toEqual([{ kind: 'add', text: 'y' }])
  })

  it('shows a new file as added lines and handles a long file around a small edit', () => {
    expect(lineDiff('', 'a\nb\n')).toEqual([
      { kind: 'add', text: 'a' },
      { kind: 'add', text: 'b' },
    ])
    const long = Array.from({ length: 20_000 }, (_, i) => `line ${i}`)
    const edited = long.map((l, i) => (i === 10_000 ? 'changed' : l))
    expect(lineDiff(long.join('\n'), edited.join('\n'), 0)).toEqual([
      { kind: 'del', text: 'line 10000' },
      { kind: 'add', text: 'changed' },
    ])
  })
})
