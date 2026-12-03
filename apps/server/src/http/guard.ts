import type { MiddlewareHandler } from 'hono'

// Corvus binds to loopback and is reached over an SSH tunnel or `tailscale serve`
// (docs/design.md). A browser on the same machine can still send it requests from any page,
// so the API refuses what a page on another site could send: a request whose Host isn't one
// Corvus is served under (DNS rebinding), and a write whose Origin isn't Corvus's own (CSRF).

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** `tailscale serve` forwards `<machine>.<tailnet>.ts.net`; the Vite dev server allows the same. */
const ALLOWED_HOST_SUFFIXES = ['.ts.net']

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether a hostname (no port) is one Corvus is served under. */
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

/** Ports as URL writes them: the default port is the empty string. */
function portOf(url: URL): string {
  return url.port || (url.protocol === 'https:' ? '443' : '80')
}

/**
 * Refuse requests a page on another site could make. Every request needs an allowed Host. A
 * write (any method but GET, HEAD and OPTIONS) that carries an Origin must come from the same
 * origin as the request (the Vite dev server's proxy keeps the browser's Host, so its writes
 * are same-origin too). The one allowance: a loopback name standing in for another on the same
 * port (`localhost:5173` against `127.0.0.1:5173`). A page served by some other local server,
 * on another port, can't write. One marked `Sec-Fetch-Site: cross-site` is refused too. Clients
 * that send no Origin, like curl and the CLI, are let through.
 */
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

/**
 * The explorer kit (`/kit/*`, ADR-0015) is loaded by built explorers, which run in sandboxed
 * frames with an opaque origin (`Origin: null`). Their module scripts and fonts are CORS
 * requests, so the kit, and only the kit, is readable from any origin. It holds nothing but
 * public library code.
 */
export function kitCors(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    c.header('Access-Control-Allow-Origin', '*')
    c.header('Cross-Origin-Resource-Policy', 'cross-origin')
  }
}
