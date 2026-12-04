import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { listen } from './serve.ts'

const fetch = (): Response => new Response('ok')

describe('listen', () => {
  it('serves once listening', async () => {
    const server = await listen(fetch, '127.0.0.1', await freePort())
    const address = server.address()
    expect(address).not.toBeNull()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('reports a busy port in one line', async () => {
    const port = await freePort()
    const first = await listen(fetch, '127.0.0.1', port)
    await expect(listen(fetch, '127.0.0.1', port)).rejects.toThrow(`Port ${port} is already in use`)
    await new Promise<void>((resolve) => first.close(() => resolve()))
  })

  it('rejects an out-of-range port instead of hanging', async () => {
    await expect(listen(fetch, '127.0.0.1', 70000)).rejects.toThrow(/port/i)
  })
})

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}
