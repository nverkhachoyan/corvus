import { useCallback, useEffect, useState } from 'react'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'library' }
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
  if (cleaned === 'library') {
    return { view: 'library' }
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
  if (route.view === 'library') {
    return '#/library'
  }
  if (route.view === 'review') {
    return `#/review/${encodeURIComponent(route.artifactId)}`
  }
  if (route.threadId) {
    return `#/chat/${encodeURIComponent(route.threadId)}`
  }
  return '#/chat'
}

export function useHashRoute(): [Route, (route: Route, options?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHash(window.location.hash))
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigate = useCallback((next: Route, options?: { replace?: boolean }) => {
    const nextHash = formatRoute(next)
    if (options?.replace) {
      window.history.replaceState(null, '', nextHash)
      setRoute(next)
    } else if (window.location.hash !== nextHash) {
      window.location.hash = nextHash
      setRoute(next)
    } else {
      setRoute(next)
    }
  }, [])

  return [route, navigate]
}
