import { AsyncLocalStorage } from 'node:async_hooks'

const tails = new Map<string, Promise<void>>()
const held = new AsyncLocalStorage<ReadonlySet<string>>()

// Book writes read book.yaml and the chapter text, then write them back, so two at once lose
// one's change. Runs them one at a time per book, in this process; nested calls don't wait.
export async function withBookLock<T>(bookId: string, fn: () => Promise<T>): Promise<T> {
  const mine = held.getStore()
  if (mine?.has(bookId)) return fn()
  const before = tails.get(bookId) ?? Promise.resolve()
  const done = Promise.withResolvers<void>()
  const tail = before.then(() => done.promise)
  tails.set(bookId, tail)
  await before
  try {
    return await held.run(new Set([...(mine ?? []), bookId]), fn)
  } finally {
    done.resolve()
    if (tails.get(bookId) === tail) tails.delete(bookId)
  }
}
