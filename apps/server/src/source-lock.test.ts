import { describe, expect, it } from 'vitest'
import { withSourceLock } from './source-lock.ts'

function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, open: () => resolve() }
}

describe('withSourceLock', () => {
  it('runs writes to one book one at a time, in the order they came', async () => {
    const order: string[] = []
    const first = gate()
    const a = withSourceLock('bk', async () => {
      order.push('a start')
      await first.promise
      order.push('a end')
    })
    const b = withSourceLock('bk', async () => {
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
    const a = withSourceLock('one', () => first.promise)
    await expect(withSourceLock('two', async () => 'ran')).resolves.toBe('ran')
    first.open()
    await a
  })

  it('lets a write that already holds the lock take it again', async () => {
    await expect(
      withSourceLock('bk', () => withSourceLock('bk', async () => 'nested')),
    ).resolves.toBe('nested')
  })

  it('lets the next write run after one fails', async () => {
    await expect(
      withSourceLock('bk', async () => {
        throw new Error('broke')
      }),
    ).rejects.toThrow('broke')
    await expect(withSourceLock('bk', async () => 'next')).resolves.toBe('next')
  })
})
