import { AsyncLocalStorage } from 'node:async_hooks'

const tails = new Map<string, Promise<void>>()
const held = new AsyncLocalStorage<ReadonlySet<string>>()

// Runs work on one source id one at a time, in this process; nested calls don't wait. Book writes
// read book.yaml and a chapter and write them back, and adding or removing a source owns its folder.
export async function withSourceLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const mine = held.getStore()
  if (mine?.has(id)) return fn()
  const before = tails.get(id) ?? Promise.resolve()
  const done = Promise.withResolvers<void>()
  const tail = before.then(() => done.promise)
  tails.set(id, tail)
  await before
  try {
    return await held.run(new Set([...(mine ?? []), id]), fn)
  } finally {
    done.resolve()
    if (tails.get(id) === tail) tails.delete(id)
  }
}
