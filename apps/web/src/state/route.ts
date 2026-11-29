import { useSyncExternalStore } from 'react'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'review'; artifactId: string }
  /** A guide in the Reader: its contents (`file` null) or one section, at cited lines. */
  | { view: 'read'; guideId: string; file: string | null; lines: LineSpan | null }

export type LineSpan = { start: number; end: number }

const LINES_SEGMENT = /^L([1-9]\d*)(?:-([1-9]\d*))?$/

function parseLines(segment: string): LineSpan | null {
  const m = LINES_SEGMENT.exec(segment)
  if (!m) return null
  const start = Number(m[1])
  const end = m[2] ? Number(m[2]) : start
  return end >= start ? { start, end } : null
}

function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '').replace(/\/+$/, '')
  if (cleaned === 'sources') {
    return { view: 'sources' }
  }
  if (cleaned.startsWith('review/') && cleaned.length > 'review/'.length) {
    return { view: 'review', artifactId: decodeId(cleaned.slice('review/'.length)) }
  }
  if (cleaned.startsWith('read/')) {
    // #/read/<guide>[/<section file>[/L<start>-<end>]]
    const [guideId, file, lines] = cleaned.slice('read/'.length).split('/')
    if (guideId) {
      return {
        view: 'read',
        guideId: decodeId(guideId),
        file: file ? decodeId(file) : null,
        lines: file && lines ? parseLines(lines) : null,
      }
    }
  }
  if (cleaned === 'chat' || cleaned === '') {
    return { view: 'chat', threadId: null }
  }
  if (cleaned.startsWith('chat/')) {
    const rawId = cleaned.slice('chat/'.length)
    if (rawId.length > 0) {
      return { view: 'chat', threadId: decodeId(rawId) }
    }
  }
  return { view: 'chat', threadId: null }
}

export function formatRoute(route: Route): string {
  if (route.view === 'sources') {
    return '#/sources'
  }
  if (route.view === 'review') {
    return `#/review/${encodeURIComponent(route.artifactId)}`
  }
  if (route.view === 'read') {
    const base = `#/read/${encodeURIComponent(route.guideId)}`
    if (!route.file) return base
    const lines = route.lines
      ? `/L${route.lines.start}${route.lines.end !== route.lines.start ? `-${route.lines.end}` : ''}`
      : ''
    return `${base}/${encodeURIComponent(route.file)}${lines}`
  }
  if (route.threadId) {
    return `#/chat/${encodeURIComponent(route.threadId)}`
  }
  return '#/chat'
}

/** The Library panel sits beside Chat and Review, not the Sources page or the Reader. */
export function hasLibraryPanel(route: Route): boolean {
  return route.view !== 'sources' && route.view !== 'read'
}

const DEFAULT_ROUTE: Route = { view: 'chat', threadId: null }

let currentHash: string | null = null
let currentRoute: Route = DEFAULT_ROUTE
let lastOutsideReview: Route = DEFAULT_ROUTE
const listeners = new Set<() => void>()
let listening = false

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function syncFromWindow(): Route {
  if (typeof window === 'undefined') return currentRoute
  const hash = window.location.hash
  if (hash !== currentHash) {
    currentHash = hash
    currentRoute = parseHash(hash)
    if (currentRoute.view !== 'review') {
      lastOutsideReview = currentRoute
    }
  }
  return currentRoute
}

function handleHashChange(): void {
  const prev = currentRoute
  const next = syncFromWindow()
  if (next !== prev) notify()
}

function ensureHashListener(): void {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('hashchange', handleHashChange)
}

export function getRoute(): Route {
  return syncFromWindow()
}

export function getReturnFromReview(): Route {
  syncFromWindow()
  return lastOutsideReview
}

export function navigate(next: Route, options?: { replace?: boolean }): void {
  const nextHash = formatRoute(next)
  currentHash = nextHash
  currentRoute = next
  if (next.view !== 'review') {
    lastOutsideReview = next
  }
  if (typeof window !== 'undefined') {
    if (options?.replace) {
      window.history.replaceState(null, '', nextHash)
    } else if (window.location.hash !== nextHash) {
      window.location.hash = nextHash
    }
  }
  notify()
}

export function leaveReview(): void {
  navigate(getReturnFromReview())
}

export function subscribeRoute(listener: () => void): () => void {
  ensureHashListener()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeRoute, getRoute, () => DEFAULT_ROUTE)
}

/** Resets in-memory route tracking between browser tests. */
export function resetRouteState(): void {
  currentHash = null
  currentRoute = DEFAULT_ROUTE
  lastOutsideReview = DEFAULT_ROUTE
}
