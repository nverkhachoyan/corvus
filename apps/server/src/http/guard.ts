import type { MiddlewareHandler } from 'hono'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
// `tailscale serve` forwards `<machine>.<tailnet>.ts.net`; Vite dev allows the same.
const ALLOWED_HOST_SUFFIXES = ['.ts.net']
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function isAllowedHostname(hostname: string): boolean {
  const name = hostname.toLowerCase()
  return LOOPBACK_HOSTS.has(name) || ALLOWED_HOST_SUFFIXES.some((suffix) => name.endsWith(suffix))
}

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

function parseOrigin(origin: string): URL | null {
  try {
    return new URL(origin)
  } catch {
    return null
  }
}

function portOf(url: URL): string {
  return url.port || (url.protocol === 'https:' ? '443' : '80')
}

// Blocks DNS rebinding (non-local/tailnet Host) and CSRF (cross-site or foreign-origin writes;
// same-port loopback aliases like localhost/127.0.0.1 are allowed, and Origin-less clients pass).
export function localOnly(): MiddlewareHandler {
  return async (c, next) => {
    const url = new URL(c.req.url)
    if (!isAllowedHostname(url.hostname)) {
      return c.json({ error: `Host not allowed: ${url.host}` }, 403)
    }

    if (!SAFE_METHODS.has(c.req.method)) {
      if (c.req.header('sec-fetch-site') === 'cross-site') {
        return c.json({ error: 'Cross-site requests are not allowed' }, 403)
      }
      const originHeader = c.req.header('origin')
      if (originHeader !== undefined) {
        const origin = parseOrigin(originHeader)
        const sameOrigin = origin !== null && origin.host === url.host
        const loopbackAlias =
          origin !== null &&
          isLoopbackHostname(origin.hostname) &&
          isLoopbackHostname(url.hostname) &&
          portOf(origin) === portOf(url)
        if (!sameOrigin && !loopbackAlias) {
          return c.json({ error: `Origin not allowed: ${originHeader}` }, 403)
        }
      }
    }

    await next()
  }
}

const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded'] as const

// Allows only direct loopback requests, never tailnet or reverse-proxied traffic.
export function loopbackOnly(): MiddlewareHandler {
  return async (c, next) => {
    const url = new URL(c.req.url)
    if (!isLoopbackHostname(url.hostname)) {
      return c.json({ error: `Loopback only: ${url.host}` }, 403)
    }
    for (const header of PROXY_HEADERS) {
      if (c.req.header(header) !== undefined) {
        return c.json({ error: 'Forwarded requests are not allowed' }, 403)
      }
    }
    await next()
  }
}

// Sandboxed explorers run with opaque Origin: null and fetch public `/kit/*` assets via CORS.
export function kitCors(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    c.header('Access-Control-Allow-Origin', '*')
    c.header('Cross-Origin-Resource-Policy', 'cross-origin')
  }
}
