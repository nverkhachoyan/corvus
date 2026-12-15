import { describe, expect, it } from 'vitest'
import { withBookLock } from './lock.ts'

function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, open: () => resolve() }
}

describe('withBookLock', () => {
  it('runs writes to one book one at a time, in the order they came', async () => {
    const order: string[] = []
    const first = gate()
    const a = withBookLock('bk', async () => {
      order.push('a start')
      await first.promise
      order.push('a end')
    })
    const b = withBookLock('bk', async () => {
      order.push('b')
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(order).toEqual(['a start'])
    first.open()
    await Promise.all([a, b])
    expect(order).toEqual(['a start', 'a end', 'b'])
  })

  it("doesn't hold up another book", async () => {
    const first = gate()
    const a = withBookLock('one', () => first.promise)
    await expect(withBookLock('two', async () => 'ran')).resolves.toBe('ran')
    first.open()
    await a
  })

  it('lets a write that already holds the lock take it again', async () => {
    await expect(withBookLock('bk', () => withBookLock('bk', async () => 'nested'))).resolves.toBe(
      'nested',
    )
  })

  it('lets the next write run after one fails', async () => {
    await expect(
      withBookLock('bk', async () => {
        throw new Error('broke')
      }),
    ).rejects.toThrow('broke')
    await expect(withBookLock('bk', async () => 'next')).resolves.toBe('next')
  })
})
