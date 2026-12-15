import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { StatusDto } from '@corvus/shared/notebooks'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/db.ts'
import { listen, runServe } from './serve.ts'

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
