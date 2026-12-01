import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/index.ts'
import { createApp } from './app.ts'
import { isAllowedHostname, localOnly } from './guard.ts'

function guardedApp(): Hono {
  const app = new Hono()
  app.use('*', localOnly())
  app.get('/api/ping', (c) => c.json({ ok: true }))
  app.post('/api/ping', (c) => c.json({ ok: true }))
  app.delete('/api/ping', (c) => c.json({ ok: true }))
  return app
}

describe('isAllowedHostname', () => {
  it('allows loopback names and tailnet hosts, and nothing else', () => {
    expect(isAllowedHostname('localhost')).toBe(true)
    expect(isAllowedHostname('127.0.0.1')).toBe(true)
    expect(isAllowedHostname('[::1]')).toBe(true)
    expect(isAllowedHostname('box.tail1234.ts.net')).toBe(true)
    expect(isAllowedHostname('BOX.TAIL1234.TS.NET')).toBe(true)
    expect(isAllowedHostname('evil.example')).toBe(false)
    expect(isAllowedHostname('ts.net.evil.example')).toBe(false)
    expect(isAllowedHostname('192.168.1.10')).toBe(false)
  })
})

describe('localOnly guard', () => {
  it('refuses a request whose Host is not a local or tailnet name (DNS rebinding)', async () => {
    const app = guardedApp()
    const res = await app.request('http://evil.example:4321/api/ping')
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Host not allowed: evil.example:4321' })
  })

  it('serves reads on loopback and tailnet hosts', async () => {
    const app = guardedApp()
    expect((await app.request('http://127.0.0.1:4321/api/ping')).status).toBe(200)
    expect((await app.request('http://localhost:4321/api/ping')).status).toBe(200)
    expect((await app.request('https://box.tail1234.ts.net/api/ping')).status).toBe(200)
  })

  it('refuses a cross-site write, even as a text/plain simple request', async () => {
    const app = guardedApp()
    const res = await app.request('http://127.0.0.1:4321/api/ping', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
      body: '{"id":"pwn"}',
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Origin not allowed: https://evil.example' })
  })

  it('refuses an opaque "null" Origin and a write marked cross-site', async () => {
    const app = guardedApp()
    const nullOrigin = await app.request('http://127.0.0.1:4321/api/ping', {
      method: 'DELETE',
      headers: { Origin: 'null' },
    })
    expect(nullOrigin.status).toBe(403)
    const crossSite = await app.request('http://127.0.0.1:4321/api/ping', {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(crossSite.status).toBe(403)
  })

  it('lets through same-origin writes, the Vite dev origin, and clients with no Origin', async () => {
    const app = guardedApp()
    const sameOrigin = await app.request('https://box.tail1234.ts.net/api/ping', {
      method: 'POST',
      headers: { Origin: 'https://box.tail1234.ts.net', 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(sameOrigin.status).toBe(200)
    const viteDev = await app.request('http://127.0.0.1:5173/api/ping', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173' },
    })
    expect(viteDev.status).toBe(200)
    const cli = await app.request('http://127.0.0.1:4321/api/ping', { method: 'POST' })
    expect(cli.status).toBe(200)
  })

  it('refuses a write from another tailnet host', async () => {
    const app = guardedApp()
    const res = await app.request('https://box.tail1234.ts.net/api/ping', {
      method: 'POST',
      headers: { Origin: 'https://other.tail9999.ts.net' },
    })
    expect(res.status).toBe(403)
  })
})

describe('createApp uses the guard', () => {
  it('refuses a cross-site POST that would create a notebook, and creates nothing', async () => {
    const db = openMemoryDb()
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const res = await app.request('http://127.0.0.1:4321/api/notebooks', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
      body: '{"name":"pwned"}',
    })
    expect(res.status).toBe(403)
    const list = (await (await app.request('/api/notebooks')).json()) as { name: string }[]
    expect(list.map((n) => n.name)).not.toContain('pwned')
  })

  it('refuses a file read sent with a foreign Host', async () => {
    const db = openMemoryDb()
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const res = await app.request('http://evil.example:4321/api/files?ref=demo:.env')
    expect(res.status).toBe(403)
  })
})
