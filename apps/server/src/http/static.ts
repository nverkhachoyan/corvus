import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type MiddlewareHandler } from 'hono'

const IMMUTABLE = 'public, max-age=31536000, immutable'
const REVALIDATE = 'no-cache'

// Vite content-hashes everything under /assets/; /kit/<version>/ is versioned by directory only.
const HASHED_PREFIX = '/assets/'
const NO_SPA_FALLBACK = [HASHED_PREFIX, '/kit/']

export function cacheControlFor(requestPath: string): string {
  return requestPath.startsWith(HASHED_PREFIX) ? IMMUTABLE : REVALIDATE
}

export function isNotModified(lastModified: string, ifModifiedSince: string): boolean {
  const modified = Date.parse(lastModified)
  const since = Date.parse(ifModifiedSince)
  if (Number.isNaN(modified) || Number.isNaN(since)) return false
  // HTTP dates have whole-second precision, so compare at that precision.
  return Math.floor(modified / 1000) <= Math.floor(since / 1000)
}

// serveStatic builds its own Response, so headers are added here, after it returns.
function cachingHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    if (c.res.status !== 200 && c.res.status !== 206) return
    c.res.headers.set('Cache-Control', cacheControlFor(c.req.path))
    const ifModifiedSince = c.req.header('If-Modified-Since')
    const lastModified = c.res.headers.get('Last-Modified')
    if (
      c.res.status !== 200 ||
      !ifModifiedSince ||
      !lastModified ||
      c.req.header('If-None-Match') !== undefined ||
      !isNotModified(lastModified, ifModifiedSince)
    ) {
      return
    }
    const headers = new Headers(c.res.headers)
    headers.delete('Content-Length')
    await c.res.body?.cancel()
    c.res = new Response(null, { status: 304, headers })
  }
}

export function webRoutes(root: string): Hono {
  const app = new Hono()
  app.use('*', cachingHeaders())
  app.use('*', serveStatic({ root, precompressed: true }))

  const indexPath = join(root, 'index.html')
  if (existsSync(indexPath)) {
    app.get('*', (c, next) =>
      NO_SPA_FALLBACK.some((prefix) => c.req.path.startsWith(prefix)) ? c.notFound() : next(),
    )
    app.get('*', serveStatic({ path: indexPath, precompressed: true }))
  }
  return app
}
