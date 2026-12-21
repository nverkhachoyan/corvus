import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/db.ts'
import { createApp, MAX_REQUEST_BYTES } from './app.ts'
import { isAllowedHostname, localOnly, loopbackOnly } from './guard.ts'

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

  it('lets a loopback name stand in for another on the same port, and nothing more', async () => {
    const app = guardedApp()
    const alias = await app.request('http://127.0.0.1:5173/api/ping', {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(alias.status).toBe(200)
    const otherLocalServer = await app.request('http://127.0.0.1:4321/api/ping', {
      method: 'POST',
      headers: { Origin: 'http://localhost:3000' },
    })
    expect(otherLocalServer.status).toBe(403)
    const loopbackOriginOnTailnet = await app.request('https://box.tail1234.ts.net/api/ping', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:443' },
    })
    expect(loopbackOriginOnTailnet.status).toBe(403)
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

  it('refuses a request body over the limit with a 413', async () => {
    const db = openMemoryDb()
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const res = await app.request('http://127.0.0.1:4321/api/notebooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x'.repeat(MAX_REQUEST_BYTES) }),
    })
    expect(res.status).toBe(413)
    const list = (await (await app.request('/api/notebooks')).json()) as { name: string }[]
    expect(list.map((n) => n.name)).toEqual(['My notebook'])
  })

  it('refuses a file read sent with a foreign Host', async () => {
    const db = openMemoryDb()
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const res = await app.request('http://evil.example:4321/api/files?ref=demo:.env')
    expect(res.status).toBe(403)
  })
})

describe('loopbackOnly guard', () => {
  function loopbackApp(): Hono {
    const app = new Hono()
    app.use('*', loopbackOnly())
    app.get('/api/activity', (c) => c.json({ ok: true }))
    return app
  }

  it('allows direct loopback hosts', async () => {
    const app = loopbackApp()
    expect((await app.request('http://127.0.0.1:4321/api/activity')).status).toBe(200)
    expect((await app.request('http://localhost:4321/api/activity')).status).toBe(200)
    expect((await app.request('http://[::1]:4321/api/activity')).status).toBe(200)
  })

  it('refuses tailnet hosts and proxy-forwarded requests', async () => {
    const app = loopbackApp()
    expect((await app.request('https://box.tail1234.ts.net/api/activity')).status).toBe(403)
    expect((await app.request('http://evil.example:4321/api/activity')).status).toBe(403)
    expect(
      (
        await app.request('http://127.0.0.1:4321/api/activity', {
          headers: { 'X-Forwarded-For': '100.64.0.1' },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request('http://127.0.0.1:4321/api/activity', {
          headers: { 'X-Forwarded-Host': 'box.tail1234.ts.net' },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request('http://127.0.0.1:4321/api/activity', {
          headers: { Forwarded: 'for=100.64.0.1' },
        })
      ).status,
    ).toBe(403)
  })
})
