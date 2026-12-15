import { describe, expect, it } from 'vitest'
import { formatConsoleArgs, guardConsole } from './consoleGuard.ts'

function fakeConsole() {
  const printed: string[] = []
  return {
    printed,
    error: (...args: unknown[]) => {
      printed.push(`error ${args.join(' ')}`)
    },
    warn: (...args: unknown[]) => {
      printed.push(`warn ${args.join(' ')}`)
    },
  }
}

describe('formatConsoleArgs', () => {
  it('fills printf-style placeholders the way React writes its warnings', () => {
    expect(
      formatConsoleArgs([
        'Each child in a list should have a unique "key" prop.%s%s',
        ' Check the render method of `Rows`.',
        '',
      ]),
    ).toBe(
      'Each child in a list should have a unique "key" prop. Check the render method of `Rows`.',
    )
    expect(formatConsoleArgs(['%d%% done', 50])).toBe('50% done')
    expect(formatConsoleArgs(['%cstyled', 'color: red'])).toBe('styled')
  })

  it('appends arguments without a placeholder and describes non-strings', () => {
    expect(formatConsoleArgs(['failed:', { status: 500 }, 3])).toBe('failed: {"status":500} 3')
    expect(formatConsoleArgs([new Error('boom')])).toContain('boom')
    expect(formatConsoleArgs(['%s and %s', 'one'])).toBe('one and %s')
  })
})

describe('guardConsole', () => {
  it('records errors and warnings and still prints them', () => {
    const target = fakeConsole()
    const guard = guardConsole(target)
    target.error('Warning: %s', 'bad nesting')
    target.warn('deprecated')
    expect(guard.stop()).toEqual([
      'console.error: Warning: bad nesting',
      'console.warn: deprecated',
    ])
    expect(target.printed).toEqual(['error Warning: %s bad nesting', 'warn deprecated'])
  })

  it('restores the original methods on stop and records nothing after', () => {
    const target = fakeConsole()
    const { error, warn } = target
    const guard = guardConsole(target)
    expect(guard.stop()).toEqual([])
    expect(target.error).toBe(error)
    expect(target.warn).toBe(warn)
    target.error('later')
    expect(guard.stop()).toEqual([])
  })

  it('lets a test that mocks a method silence it', () => {
    const target = fakeConsole()
    const guard = guardConsole(target)
    target.error = () => {}
    target.error('expected')
    target.warn('unexpected')
    expect(guard.stop()).toEqual(['console.warn: unexpected'])
  })
})
