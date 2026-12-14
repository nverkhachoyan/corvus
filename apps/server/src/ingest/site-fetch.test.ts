import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createSiteFetcher,
  type Guard,
  isPublicAddress,
  type Lookup,
  publicOnly,
  reachesPrivateNetwork,
} from './site-fetch.ts'
import { importSite } from './website.ts'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.closeAllConnections()
          s.close(() => resolve())
        }),
    ),
  )
})

async function serve(handler: RequestListener): Promise<{ base: string; hits: string[] }> {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(req.url ?? '')
    handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { base: `http://127.0.0.1:${port}`, hits }
}

const lookupTable =
  (table: Record<string, string[]>): Lookup =>
  async (host) => {
    const found = table[host]
    if (!found) throw new Error(`getaddrinfo ENOTFOUND ${host}`)
    return found
  }

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '127.8.9.10',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.100.100.100',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::127.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    'fd00::1',
    'fe80::1%eth0',
    'ff02::1',
    'not an address',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false)
  })

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '::ffff:8.8.8.8', '2606:4700::1111'])(
    'accepts %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true)
    },
  )
})

describe('publicOnly', () => {
  const guard = publicOnly(
    lookupTable({
      'book.example': ['93.184.216.34'],
      'meta.example': ['169.254.169.254'],
      'split.example': ['93.184.216.34', '10.0.0.5'],
      localhost: ['127.0.0.1', '::1'],
    }),
  )

  it('lets a public host through', async () => {
    await expect(guard(new URL('https://book.example/ch1.html'))).resolves.toBeUndefined()
  })

  it.each([
    'http://meta.example/latest/',
    'http://split.example/',
    'http://localhost:4321/api/settings',
    'http://127.1/',
    'http://0x7f000001/',
    'http://[::ffff:127.0.0.1]:4321/',
    'http://[::1]/',
  ])('refuses %s', async (url) => {
    await expect(guard(new URL(url))).rejects.toThrow(/local or private network/)
  })

  it('passes a failed lookup on', async () => {
    await expect(guard(new URL('http://nowhere.example/'))).rejects.toThrow(/ENOTFOUND/)
  })
})

describe('reachesPrivateNetwork', () => {
  const lookup = lookupTable({
    'docs.example': ['93.184.216.34'],
    'wiki.corp.example': ['10.20.30.40'],
  })

  it('tells a typed local or intranet address from a public one', async () => {
    expect(await reachesPrivateNetwork('http://127.0.0.1:8000/book/', lookup)).toBe(true)
    expect(await reachesPrivateNetwork('http://wiki.corp.example/guide/', lookup)).toBe(true)
    expect(await reachesPrivateNetwork('https://docs.example/guide/', lookup)).toBe(false)
    expect(await reachesPrivateNetwork('https://missing.example/', lookup)).toBe(false)
  })
})

describe('createSiteFetcher', () => {
  const fetcher = createSiteFetcher({ timeoutMs: 5_000 })

  it('stops reading a chunked body as soon as it passes the cap', async () => {
    let sent = 0
    let closed = false
    const { base } = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      const chunk = Buffer.alloc(64 * 1024, 1)
      const pump = (): void => {
        if (closed || sent > 64 * 1024 * 1024) {
          res.end()
          return
        }
        sent += chunk.byteLength
        if (res.write(chunk)) setImmediate(pump)
        else res.once('drain', pump)
      }
      res.on('close', () => {
        closed = true
      })
      pump()
    })
    await expect(fetcher(`${base}/huge.png`, { maxBytes: 256 * 1024 })).rejects.toThrow(
      /huge\.png is larger than 0\.25 MB/,
    )
    await expect.poll(() => closed).toBe(true)
    expect(sent).toBeLessThan(16 * 1024 * 1024)
  })

  it('refuses an oversized Content-Length before reading', async () => {
    const { base } = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Length': String(2 * 1024 * 1024) })
      res.end(Buffer.alloc(2 * 1024 * 1024))
    })
    await expect(fetcher(`${base}/big`, { maxBytes: 1024 * 1024 })).rejects.toThrow(
      /larger than 1 MB/,
    )
  })

  it('follows redirects and reports the final address', async () => {
    const { base, hits } = await serve((req, res) => {
      if (req.url === '/old/') {
        res.writeHead(301, { Location: '/new/' })
        return res.end()
      }
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<p>hi</p>')
    })
    const got = await fetcher(`${base}/old/`, { maxBytes: 1024 })
    expect(got.url).toBe(`${base}/new/`)
    expect(got.contentType).toBe('text/html')
    expect(new TextDecoder().decode(got.body)).toBe('<p>hi</p>')
    expect(hits).toEqual(['/old/', '/new/'])
  })

  it('checks every redirect hop with the guard', async () => {
    const inner = await serve((_req, res) => res.end('secret'))
    const outer = await serve((_req, res) => {
      res.writeHead(302, { Location: `${inner.base}/api/settings` })
      res.end()
    })
    const guard: Guard = async (url) => {
      if (url.origin === inner.base) throw new Error(`${url.href} is on a local or private network`)
    }
    const guarded = createSiteFetcher({ timeoutMs: 5_000, guard })
    await expect(guarded(`${outer.base}/page.html`, { maxBytes: 1024 })).rejects.toThrow(
      /local or private network/,
    )
    expect(inner.hits).toEqual([])
  })

  it('refuses redirect loops and non-http targets', async () => {
    const { base } = await serve((req, res) => {
      res.writeHead(302, { Location: req.url === '/file' ? 'file:///etc/passwd' : '/loop' })
      res.end()
    })
    await expect(fetcher(`${base}/loop`, { maxBytes: 1024 })).rejects.toThrow(/too many redirects/)
    await expect(fetcher(`${base}/file`, { maxBytes: 1024 })).rejects.toThrow(
      /isn't an http\(s\) address/,
    )
  })
})

describe('importSite over HTTP', () => {
  it('keeps the chapter when an image is refused, with a warning', async () => {
    const inner = await serve((_req, res) => res.end('not for you'))
    const site = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(
        `<html><head><title>Guide</title></head><body><h1>One</h1><p>Text.</p>` +
          `<img src="${inner.base}/api/settings" alt="x"></body></html>`,
      )
    })
    const guard: Guard = async (url) => {
      if (url.origin === inner.base) throw new Error(`${url.href} is on a local or private network`)
    }
    const result = await importSite(`${site.base}/guide/`, {
      fetcher: createSiteFetcher({ timeoutMs: 5_000, guard }),
    })
    expect(result.chapters.map((c) => c.title)).toEqual(['One'])
    expect(result.chapters[0]?.figures).toEqual([])
    expect(result.warnings).toEqual([
      expect.stringMatching(/^Image .*\/api\/settings: .*local or private network/),
    ])
    expect(inner.hits).toEqual([])
  })
})
