import { describe, expect, it } from 'vitest'
import { formatLines } from './format.ts'

describe('formatLines', () => {
  it('formats lines with right-aligned line numbers and separator', () => {
    const text = 'a\nb\nc'
    expect(formatLines(text, 9)).toBe(' 9 │ a\n10 │ b\n11 │ c')
  })

  it('handles single line at line 1', () => {
    expect(formatLines('hello', 1)).toBe('1 │ hello')
  })

  it('handles empty string', () => {
    expect(formatLines('', 1)).toBe('')
  })

  it('treats trailing newline as line terminator', () => {
    expect(formatLines('first\nsecond\n', 1)).toBe('1 │ first\n2 │ second')
  })

  it('formats wide line numbers correctly', () => {
    const text = 'alpha\nbeta\ngamma'
    expect(formatLines(text, 99)).toBe(' 99 │ alpha\n100 │ beta\n101 │ gamma')
  })

  it('formats empty single line', () => {
    expect(formatLines('\n', 1)).toBe('1 │ ')
  })
})
