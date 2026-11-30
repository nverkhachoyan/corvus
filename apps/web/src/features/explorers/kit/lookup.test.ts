import { describe, expect, it } from 'vitest'
import { at, must, oneOf } from './lookup.ts'

describe('lookup helpers', () => {
  it('at returns an item and throws past the end', () => {
    expect(at(['a', 'b'], 1)).toBe('b')
    expect(() => at(['a'], 1)).toThrow(RangeError)
  })

  it('must passes a found item through and names what is missing', () => {
    expect(must(3, 'number')).toBe(3)
    expect(() => must(undefined, 'drive')).toThrow('no drive')
  })

  it('oneOf narrows a string to one of the values', () => {
    expect(oneOf(['hdd', 'ssd'] as const, 'ssd')).toBe('ssd')
    expect(() => oneOf(['hdd', 'ssd'] as const, 'tape')).toThrow('no option tape')
  })
})
