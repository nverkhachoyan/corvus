import { API_ROUTES } from './api-routes.gen.ts'

export { API_ROUTES }

/** The server route (`METHOD /api/...` from API_ROUTES) a request would reach, or null. */
export function matchApiRoute(
  method: string,
  pathname: string,
  routes: readonly string[] = API_ROUTES,
): string | null {
  const upper = method.toUpperCase()
  const segments = pathname.split('/')
  for (const route of routes) {
    const space = route.indexOf(' ')
    const routeMethod = route.slice(0, space)
    // Hono answers HEAD from a GET route.
    if (routeMethod !== upper && !(upper === 'HEAD' && routeMethod === 'GET')) continue
    if (patternMatches(route.slice(space + 1).split('/'), segments)) return route
  }
  return null
}

function patternMatches(pattern: readonly string[], segments: readonly string[]): boolean {
  for (const [i, part] of pattern.entries()) {
    if (part === '*' && i === pattern.length - 1) return segments.length > i
    const segment = segments[i]
    if (segment === undefined) return false
    if (part.startsWith(':') ? segment === '' : segment !== part) return false
  }
  return segments.length === pattern.length
}
