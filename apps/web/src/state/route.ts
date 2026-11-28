import { useSyncExternalStore } from 'react'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'review'; artifactId: string }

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
  if (route.threadId) {
    return `#/chat/${encodeURIComponent(route.threadId)}`
  }
  return '#/chat'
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
