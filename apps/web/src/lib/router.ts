import { useCallback, useEffect, useState } from 'react'

export type Route = { view: 'chat'; threadId: string | null } | { view: 'sources' }

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '').replace(/\/+$/, '')
  if (cleaned === 'sources') {
    return { view: 'sources' }
  }
  if (cleaned === 'chat' || cleaned === '') {
    return { view: 'chat', threadId: null }
  }
  if (cleaned.startsWith('chat/')) {
    const rawId = cleaned.slice('chat/'.length)
    if (rawId.length > 0) {
      try {
        return { view: 'chat', threadId: decodeURIComponent(rawId) }
      } catch {
        return { view: 'chat', threadId: rawId }
      }
    }
  }
  return { view: 'chat', threadId: null }
}

export function formatRoute(route: Route): string {
  if (route.view === 'sources') {
    return '#/sources'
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
