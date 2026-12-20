import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { IncomingMessage, request, ServerResponse } from 'node:http'
import { createServer, Socket } from 'node:net'
import { join } from 'node:path'
import type { StatusDto } from '@corvus/shared/notebooks'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/db.ts'
import { createRequestDrainer, listen, runServe } from './serve.ts'

const fetchHandler = (): Response => new Response('ok')

// Uses node:http because fetch forbids overriding the Host header.
function statusWithHost(baseUrl: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(`${baseUrl}/api/notebooks`, { headers: { Host: host } }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

describe('listen', () => {
  it('serves once listening', async () => {
    const server = await listen(fetchHandler, '127.0.0.1', await freePort())
    const address = server.address()
    expect(address).not.toBeNull()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('reports a busy port in one line', async () => {
    const port = await freePort()
    const first = await listen(fetchHandler, '127.0.0.1', port)
    await expect(listen(fetchHandler, '127.0.0.1', port)).rejects.toThrow(
      `Port ${port} is already in use`,
    )
    await new Promise<void>((resolve) => first.close(() => resolve()))
  })

  it('rejects an out-of-range port instead of hanging', async () => {
    await expect(listen(fetchHandler, '127.0.0.1', 70000)).rejects.toThrow(/port/i)
  })
})

describe('runServe', () => {
  it('runs runServe on port 0, tidies leftovers, and cleanly shuts down on abort', async () => {
    const db = openMemoryDb()
    const dataDir = await tempDir('corvus-serve-datadir-')
    const leftover = join(dataDir, 'books', `.removing-bk-${randomUUID()}`)
    await mkdir(join(leftover, 'ch01'), { recursive: true })
    await writeFile(join(leftover, 'ch01', 'a.md'), '# A\n')
    const abort = new AbortController()
    const logs: string[] = []

    let boundUrl = ''
    const servePromise = runServe(db, {
      dataDir,
      host: '127.0.0.1',
      port: 0,
      signal: abort.signal,
      log: (line) => {
        logs.push(line)
        const match = /^corvus: (http:\/\/\S+)/.exec(line)
        if (match?.[1]) {
          boundUrl = match[1]
        }
      },
    })

    for (let i = 0; i < 50; i++) {
      if (boundUrl) break
      await new Promise((r) => setTimeout(r, 50))
    }

    expect(boundUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)

    const tidied = 'corvus: removed 1 leftover folder(s) and file(s) from interrupted writes'
    for (let i = 0; i < 100; i++) {
      if (logs.includes(tidied)) break
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(logs).toContain(tidied)
    expect(existsSync(leftover)).toBe(false)

    const res = await fetch(`${boundUrl}/api/notebooks/default/status`)
    expect(res.status).toBe(200)
    const json = (await res.json()) as StatusDto
    expect(json.sources).toEqual([])

    expect(await statusWithHost(boundUrl, 'evil.example')).toBe(403)
    expect(await statusWithHost(boundUrl, 'box.tail1234.ts.net')).toBe(200)

    abort.abort()
    await servePromise

    await expect(fetch(`${boundUrl}/api/notebooks/default/status`)).rejects.toThrow()
    db.close()
  })
})

describe('createRequestDrainer', () => {
  it('lets an in-flight request finish its DB query before closing the database', async () => {
    const db = openMemoryDb()
    let entered!: () => void
    const inHandler = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let handlerError: unknown = null

    const drainer = createRequestDrainer(async () => {
      entered()
      await gate
      try {
        const rows = db.prepare('SELECT id FROM notebooks').all()
        return Response.json(rows)
      } catch (err) {
        handlerError = err
        throw err
      }
    })

    const port = await freePort()
    const server = await listen(drainer.fetch, '127.0.0.1', port)
    const baseUrl = `http://127.0.0.1:${port}`

    const responsePromise = fetch(`${baseUrl}/slow`)
    await inHandler

    let dbClosed = false
    const shutdownPromise = drainer.close(server, { timeoutMs: 2_000 }).then(() => {
      db.close()
      dbClosed = true
    })

    // Give the event loop a turn to confirm shutdown is waiting on the in-flight handler.
    await new Promise((r) => setTimeout(r, 20))
    expect(dbClosed).toBe(false)

    // New TCP connections are refused once shutdown has started.
    await expect(fetch(`${baseUrl}/after-shutdown`)).rejects.toThrow()

    release()
    const [res] = await Promise.all([responsePromise, shutdownPromise])
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([{ id: 'default' }])
    expect(handlerError).toBeNull()
    expect(dbClosed).toBe(true)
  })

  it('refuses new requests arriving after shutdown starts with 503 without calling the handler', async () => {
    let calls = 0
    const drainer = createRequestDrainer(() => {
      calls += 1
      return new Response('ok')
    })

    const server = await listen(drainer.fetch, '127.0.0.1', await freePort())
    await drainer.close(server, { timeoutMs: 2_000 })

    const incoming = new IncomingMessage(new Socket())
    const res = await drainer.fetch(new Request('http://127.0.0.1/api/notebooks'), {
      incoming,
      outgoing: new ServerResponse(incoming),
    })
    expect(res).toBeInstanceOf(Response)
    if (!(res instanceof Response)) throw new Error('Expected Response')
    expect(res.status).toBe(503)
    expect(res.headers.get('connection')).toBe('close')
    expect(await res.json()).toEqual({ error: 'Server is shutting down' })
    expect(calls).toBe(0)
  })

  it('bounds shutdown wait when a request never finishes', async () => {
    let entered!: () => void
    const inHandler = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const stuck = new Promise<void>((resolve) => {
      release = resolve
    })

    const drainer = createRequestDrainer(async () => {
      entered()
      await stuck
      return new Response('late')
    })

    const port = await freePort()
    const server = await listen(drainer.fetch, '127.0.0.1', port)
    const logs: string[] = []

    const req = fetch(`http://127.0.0.1:${port}/stuck`).catch(() => null)
    await inHandler

    try {
      await drainer.close(server, { timeoutMs: 50, log: (line) => logs.push(line) })
      expect(logs).toEqual(['corvus: shutdown timed out with 1 request(s) still in flight'])
    } finally {
      release()
      await req
    }
  })

  it('does not stall shutdown for an open SSE stream', async () => {
    let cancelStream: (() => void) | undefined
    const drainer = createRequestDrainer(() => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: hello\n\n'))
          cancelStream = () => {
            try {
              controller.close()
            } catch {
              // Already closed by disconnect.
            }
          }
        },
      })
      return new Response(body, {
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      })
    })

    const port = await freePort()
    const server = await listen(drainer.fetch, '127.0.0.1', port)
    const logs: string[] = []

    const res = await fetch(`http://127.0.0.1:${port}/events`)
    expect(res.status).toBe(200)
    const reader = res.body?.getReader()
    await reader?.read()

    await drainer.close(server, { timeoutMs: 5_000, log: (line) => logs.push(line) })
    expect(logs).toEqual([])
    cancelStream?.()
    await reader?.cancel().catch(() => undefined)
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
