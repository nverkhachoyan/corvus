import { describe, expect, it } from 'vitest'
import {
  contextPrompt,
  explorerContext,
  mergeContext,
  splitContextPrompt,
} from './context.logic.ts'

const disks = { ref: 'bk:ch06/01-disks.md#bdddddd', label: 'Disks · p. 248', quote: null }

describe('mergeContext', () => {
  it('adds passages once each', () => {
    const quoted = { ...disks, quote: 'hold sectors' }
    expect(mergeContext([disks], [disks, quoted])).toEqual([disks, quoted])
  })
})

describe('contextPrompt', () => {
  it('leaves a plain question alone', () => {
    expect(contextPrompt([], 'Why?')).toBe('Why?')
  })

  it('puts each passage and its quote before the question', () => {
    expect(contextPrompt([disks, { ...disks, quote: 'Tracks\nhold sectors.' }], 'Why?')).toBe(
      [
        'About `bk:ch06/01-disks.md#bdddddd` (Disks · p. 248):',
        '',
        'About `bk:ch06/01-disks.md#bdddddd` (Disks · p. 248):',
        '> Tracks hold sectors.',
        '',
        'Why?',
      ].join('\n'),
    )
  })
})

describe('splitContextPrompt', () => {
  const passages = [
    {
      ref: 'book:ch06/01-disks.md#b5d20aa',
      label: 'Disks · p. 248 · ¶ b5d20aa',
      quote: 'a platter',
    },
    { ref: 'book:ch06/02-fs.md#b111111', label: 'Filesystems · ¶ b111111', quote: null },
  ]

  it('reads back what contextPrompt wrote', () => {
    const sent = contextPrompt(passages, 'Why two?\n\nAnd how?')
    expect(splitContextPrompt(sent)).toEqual({ context: passages, text: 'Why two?\n\nAnd how?' })
  })

  it('round-trips an explorer chip ahead of a passage', () => {
    const explorer = explorerContext('0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b', ' Launch\nangle (v2)')
    const sent = contextPrompt([explorer, passages[1] ?? disks], 'Why does it drop?')
    expect(sent.split('\n')[0]).toBe(
      'About explorer `0f8e2b7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b` (Launch angle (v2)):',
    )
    expect(splitContextPrompt(sent)).toEqual({
      context: [explorer, passages[1]],
      text: 'Why does it drop?',
    })
  })

  it('leaves a message without passages, or with nothing after them, as it is', () => {
    expect(splitContextPrompt('About `x` is a word.')).toEqual({
      context: [],
      text: 'About `x` is a word.',
    })
    const only = 'About `book:ch06/01-disks.md#b5d20aa` (Disks):'
    expect(splitContextPrompt(only)).toEqual({ context: [], text: only })
  })

  it('round-trips tagged annotation tags and tools alongside file refs', () => {
    const mixed = [
      { ref: 'sysprog:ch6/load_buf.c', label: 'load_buf.c', quote: null },
      { ref: '#confused', label: '#confused', quote: null, kind: 'tag' as const },
      { ref: 'render_explorer', label: 'Explorer', quote: null, kind: 'tool' as const },
    ]
    const sent = contextPrompt(mixed, 'Visualize how the buffer wraps')
    expect(sent).toBe(
      [
        'About `sysprog:ch6/load_buf.c` (load_buf.c):',
        '',
        'Tagged `#confused`:',
        '',
        'Using tool `render_explorer` (Explorer):',
        '',
        'Visualize how the buffer wraps',
      ].join('\n'),
    )
    expect(splitContextPrompt(sent)).toEqual({
      context: mixed,
      text: 'Visualize how the buffer wraps',
    })
  })
})
