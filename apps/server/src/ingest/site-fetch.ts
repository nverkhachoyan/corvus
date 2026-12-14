import { lookup as dnsLookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

export type Fetched = { url: string; contentType: string; body: Uint8Array }
export type Fetcher = (url: string, opts: { maxBytes: number }) => Promise<Fetched>
export type Lookup = (hostname: string) => Promise<string[]>
// Throws when the import must not request `url`.
export type Guard = (url: URL) => Promise<void>

const MAX_REDIRECTS = 10
const REDIRECTS = new Set([301, 302, 303, 307, 308])

const NOT_PUBLIC = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, 'ipv4')
}
// BlockList also matches IPv4-mapped IPv6 (::ffff:a.b.c.d) against the IPv4 rules above.
for (const [network, prefix] of [
  ['::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  const bare = address.replace(/%.*$/, '')
  const family = isIP(bare)
  if (family === 0) return false
  return !NOT_PUBLIC.check(bare, family === 4 ? 'ipv4' : 'ipv6')
}

const systemLookup: Lookup = async (hostname) =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => a.address)

async function addressesOf(hostname: string, lookup: Lookup): Promise<string[]> {
  const host = hostname.replace(/^\[(.*)\]$/, '$1')
  return isIP(host) ? [host] : lookup(host)
}

// Checks names before connecting, so a DNS answer that changes in between (rebinding) slips past.
export function publicOnly(lookup: Lookup = systemLookup): Guard {
  return async (url) => {
    const addresses = await addressesOf(url.hostname, lookup)
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
      throw new Error(
        `${url.href} is on a local or private network, which an import from a public website doesn't fetch`,
      )
    }
  }
}

export async function reachesPrivateNetwork(
  url: string,
  lookup: Lookup = systemLookup,
): Promise<boolean> {
  try {
    const addresses = await addressesOf(new URL(url).hostname, lookup)
    return addresses.some((a) => !isPublicAddress(a))
  } catch {
    return false
  }
}

function tooLarge(url: string, maxBytes: number): Error {
  return new Error(`${url} is larger than ${maxBytes / 1024 / 1024} MB`)
}

async function readCapped(res: Response, maxBytes: number, url: string): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw tooLarge(url, maxBytes)
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.byteLength
  }
  return body
}

// Follows redirects by hand so the guard sees every hop.
export function createSiteFetcher(opts: { timeoutMs: number; guard?: Guard }): Fetcher {
  return async (url, { maxBytes }) => {
    const signal = AbortSignal.timeout(opts.timeoutMs)
    let current = new URL(url)
    for (let hop = 0; ; hop += 1) {
      if (current.protocol !== 'http:' && current.protocol !== 'https:') {
        throw new Error(`${url} redirects to ${current.href}, which isn't an http(s) address`)
      }
      await opts.guard?.(current)
      const res = await fetch(current, {
        redirect: 'manual',
        signal,
        headers: { 'User-Agent': 'Corvus (website import)', Accept: 'text/html,*/*;q=0.8' },
      })
      if (REDIRECTS.has(res.status)) {
        await res.body?.cancel().catch(() => {})
        const location = res.headers.get('location')
        if (!location) throw new Error(`${url}: ${res.status} redirect without a Location`)
        if (hop >= MAX_REDIRECTS) throw new Error(`${url}: too many redirects`)
        current = new URL(location, current)
        continue
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`${url}: ${res.status} ${res.statusText}`.trim())
      }
      const length = Number(res.headers.get('content-length') ?? '0')
      if (length > maxBytes) {
        await res.body?.cancel().catch(() => {})
        throw tooLarge(url, maxBytes)
      }
      const body = await readCapped(res, maxBytes, url)
      return { url: current.href, contentType: res.headers.get('content-type') ?? '', body }
    }
  }
}

// An import the learner points at a local or private address may stay there; a public one may not leave.
export async function siteFetcher(
  startUrl: string,
  opts: { timeoutMs: number; lookup?: Lookup },
): Promise<Fetcher> {
  const local = await reachesPrivateNetwork(startUrl, opts.lookup)
  return createSiteFetcher({
    timeoutMs: opts.timeoutMs,
    guard: local ? undefined : publicOnly(opts.lookup),
  })
}
