import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync } from 'node:zlib'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createTestApp } from './app.fixtures.ts'
import { cacheControlFor, isNotModified } from './static.ts'

const MTIME = new Date('2026-12-01T10:00:00Z')

async function fakeDist(): Promise<string> {
  const root = await tempDir('corvus-static-')
  await mkdir(join(root, 'assets'))
  await mkdir(join(root, 'kit', 'v3'), { recursive: true })
  const files: Record<string, string> = {
    'index.html': '<html><body>SPA shell</body></html>',
    'assets/index-abc123.js': 'console.log("entry")',
    'kit/v3/three.js': 'export const three = 1',
  }
  for (const [path, body] of Object.entries(files)) {
    await writeFile(join(root, path), body)
    await utimes(join(root, path), MTIME, MTIME)
  }
  return root
}

describe('cacheControlFor', () => {
  it('caches content-hashed assets for a year and revalidates everything else', () => {
    expect(cacheControlFor('/assets/index-abc123.js')).toBe('public, max-age=31536000, immutable')
    expect(cacheControlFor('/')).toBe('no-cache')
    expect(cacheControlFor('/n/nb1/chat')).toBe('no-cache')
    expect(cacheControlFor('/kit/v3/three.js')).toBe('no-cache')
  })
})

describe('isNotModified', () => {
  const lastModified = MTIME.toUTCString()

  it('is true when the client copy is as new as the file or newer', () => {
    expect(isNotModified(lastModified, lastModified)).toBe(true)
    expect(isNotModified(lastModified, new Date('2026-12-02T00:00:00Z').toUTCString())).toBe(true)
  })

  it('is false for an older client copy or an unparsable date', () => {
    expect(isNotModified(lastModified, new Date('2026-11-30T00:00:00Z').toUTCString())).toBe(false)
    expect(isNotModified(lastModified, 'yesterday')).toBe(false)
  })
})

describe('web routes', () => {
  it('serves hashed assets as immutable and the shell as no-cache', async () => {
    const { db, app } = createTestApp({ webDist: await fakeDist() })

    const asset = await app.request('/assets/index-abc123.js')
    expect(asset.status).toBe(200)
    expect(asset.headers.get('Content-Type')).toContain('javascript')
    expect(asset.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')

    for (const path of ['/', '/n/nb1/chat']) {
      const shell = await app.request(path)
      expect(shell.status).toBe(200)
      expect(await shell.text()).toContain('SPA shell')
      expect(shell.headers.get('Cache-Control')).toBe('no-cache')
    }

    const kit = await app.request('/kit/v3/three.js')
    expect(kit.headers.get('Cache-Control')).toBe('no-cache')
    expect(kit.headers.get('Access-Control-Allow-Origin')).toBe('*')

    db.close()
  })

  it('answers a missing asset or kit file with 404 instead of the shell', async () => {
    const { db, app } = createTestApp({ webDist: await fakeDist() })

    for (const path of ['/assets/route-OLDHASH.js', '/kit/v3/missing.js', '/kit/v9/']) {
      const res = await app.request(path)
      expect(res.status, path).toBe(404)
      expect(await res.text(), path).not.toContain('SPA shell')
    }

    db.close()
  })

  it('answers a fresh If-Modified-Since with 304 and no body', async () => {
    const { db, app } = createTestApp({ webDist: await fakeDist() })

    const fresh = await app.request('/assets/index-abc123.js', {
      headers: { 'If-Modified-Since': MTIME.toUTCString() },
    })
    expect(fresh.status).toBe(304)
    expect(await fresh.text()).toBe('')
    expect(fresh.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')

    const stale = await app.request('/', {
      headers: { 'If-Modified-Since': new Date('2026-11-01T00:00:00Z').toUTCString() },
    })
    expect(stale.status).toBe(200)

    db.close()
  })

  it('sends a precompressed copy when the client accepts it', async () => {
    const root = await fakeDist()
    const source = 'console.log("entry")'
    await writeFile(join(root, 'assets/index-abc123.js.br'), brotliCompressSync(source))
    const { db, app } = createTestApp({ webDist: root })

    const br = await app.request('/assets/index-abc123.js', {
      headers: { 'Accept-Encoding': 'gzip, br' },
    })
    expect(br.headers.get('Content-Encoding')).toBe('br')
    expect(br.headers.get('Vary')).toContain('Accept-Encoding')
    expect(br.headers.get('Content-Type')).toContain('javascript')

    const plain = await app.request('/assets/index-abc123.js')
    expect(plain.headers.get('Content-Encoding')).toBeNull()
    expect(await plain.text()).toBe(source)

    db.close()
  })
})

const builtDist = fileURLToPath(new URL('../../../web/dist', import.meta.url))
const builtIndex = join(builtDist, 'index.html')

describe.runIf(existsSync(builtIndex))('the built web app (apps/web/dist)', () => {
  it('serves every script and stylesheet index.html references', async () => {
    const html = readFileSync(builtIndex, 'utf8')
    const refs = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1] ?? '')
    expect(refs.length).toBeGreaterThan(0)
    const { db, app } = createTestApp({ webDist: builtDist })

    for (const ref of refs) {
      const res = await app.request(ref, { headers: { 'Accept-Encoding': 'br' } })
      expect(res.status, ref).toBe(200)
      expect(res.headers.get('Cache-Control'), ref).toBe('public, max-age=31536000, immutable')
      const type = res.headers.get('Content-Type') ?? ''
      expect(type, ref).toMatch(ref.endsWith('.css') ? /text\/css/ : /javascript/)
      // The build leaves files under 1 KB (such as the bundler's runtime chunk) uncompressed.
      const compressed = statSync(join(builtDist, ref)).size >= 1024
      expect(res.headers.get('Content-Encoding'), ref).toBe(compressed ? 'br' : null)
    }

    db.close()
  })
})
