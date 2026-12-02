import { describe, expect, it } from 'vitest'
import { contextPrompt, mergeContext } from './context.logic.ts'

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
