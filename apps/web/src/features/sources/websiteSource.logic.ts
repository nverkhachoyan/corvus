import { suggestSourceId } from './addSourceForm.logic.ts'

/** Path segments that say how a site is laid out, not what it is. */
const GENERIC = new Set([
  'book',
  'doc',
  'docs',
  'en',
  'en-us',
  'guide',
  'htm',
  'html',
  'index',
  'latest',
  'manual',
  'multi',
  'single',
  'split',
  'stable',
  'www',
])

/**
 * A book id from a website's URL: the last path segment that names something, else the site's
 * name. `https://beej.us/guide/bgc/html/` → `bgc`, `https://go.dev/doc/` → `go`.
 */
export function suggestWebsiteId(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return ''
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
  const segments = url.pathname
    .split('/')
    .filter((s) => s !== '')
    .map((s) => decodeSegment(s).replace(/\.[a-z0-9]+$/i, ''))
    .filter((s) => !GENERIC.has(s.toLowerCase()))
  const named = segments.at(-1)
  if (named) {
    const id = suggestSourceId(named)
    if (id) return id
  }
  const labels = url.hostname.split('.').filter((l) => l !== 'www')
  return suggestSourceId(labels[0] ?? '')
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** Whether a URL is one the server will fetch: http or https. */
export function isWebsiteUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}
