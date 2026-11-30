import { useRouterState } from '@tanstack/react-router'
import type { AppRouter } from '../app/router.tsx'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'review'; artifactId: string }
  /** A guide in the Reader: its contents (`file` null) or one section, at cited lines. */
  | { view: 'read'; guideId: string; file: string | null; lines: LineSpan | null }

export type LineSpan = { start: number; end: number }

const DEFAULT_ROUTE: Route = { view: 'chat', threadId: null }

const LINES_SEGMENT = /^L([1-9]\d*)(?:-([1-9]\d*))?$/

function formatLines(lines: LineSpan): string {
  return `L${lines.start}${lines.end !== lines.start ? `-${lines.end}` : ''}`
}

export function parseLines(segment: string): LineSpan | null {
  const m = LINES_SEGMENT.exec(segment)
  if (!m) return null
  const start = Number(m[1])
  const end = m[2] ? Number(m[2]) : start
  return end >= start ? { start, end } : null
}

/** The view a matched route shows. Params arrive decoded from the router. */
export function routeFromMatch(
  routeId: string,
  params: Readonly<Record<string, string | undefined>>,
): Route {
  if (routeId === '/sources') return { view: 'sources' }
  if (routeId === '/review/$artifactId' && params.artifactId) {
    return { view: 'review', artifactId: params.artifactId }
  }
  if (routeId === '/read/$guideId/{-$file}/{-$lines}' && params.guideId) {
    const file = params.file ?? null
    return {
      view: 'read',
      guideId: params.guideId,
      file,
      lines: file && params.lines ? parseLines(params.lines) : null,
    }
  }
  if (routeId === '/chat/{-$threadId}') return { view: 'chat', threadId: params.threadId ?? null }
  return DEFAULT_ROUTE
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
    const lines = route.lines ? `/${formatLines(route.lines)}` : ''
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

let router: AppRouter | null = null
let unsubscribe: (() => void) | null = null
let lastOutsideReview: Route = DEFAULT_ROUTE

type RouterState = AppRouter['state']

function routeFromState(state: RouterState): Route {
  const leaf = state.matches.at(-1)
  return leaf ? routeFromMatch(leaf.routeId, leaf.params) : DEFAULT_ROUTE
}

function rememberOutsideReview(state: RouterState): void {
  if (state.matches.length === 0) return
  const current = routeFromState(state)
  if (current.view !== 'review') lastOutsideReview = current
}

/**
 * Lets stores, shortcuts and handlers outside React read and change the route. Returns the
 * unbind, for use as an effect cleanup.
 */
export function bindRouter(next: AppRouter): () => void {
  resetRouteState()
  router = next
  rememberOutsideReview(next.state)
  unsubscribe = next.subscribe('onResolved', () => rememberOutsideReview(next.state))
  return () => {
    if (router === next) resetRouteState()
  }
}

export function getRoute(): Route {
  return router ? routeFromState(router.state) : DEFAULT_ROUTE
}

export function getReturnFromReview(): Route {
  return lastOutsideReview
}

export function navigate(next: Route, options?: { replace?: boolean }): Promise<void> {
  if (!router) return Promise.resolve()
  const replace = options?.replace
  switch (next.view) {
    case 'chat':
      return router.navigate({
        to: '/chat/{-$threadId}',
        params: { threadId: next.threadId ?? undefined },
        replace,
      })
    case 'sources':
      return router.navigate({ to: '/sources', replace })
    case 'review':
      return router.navigate({
        to: '/review/$artifactId',
        params: { artifactId: next.artifactId },
        replace,
      })
    case 'read':
      return router.navigate({
        to: '/read/$guideId/{-$file}/{-$lines}',
        params: {
          guideId: next.guideId,
          file: next.file ?? undefined,
          lines: next.file && next.lines ? formatLines(next.lines) : undefined,
        },
        replace,
      })
  }
}

export function leaveReview(): Promise<void> {
  return navigate(getReturnFromReview())
}

export function useRoute(): Route {
  return useRouterState({ select: routeFromState, structuralSharing: true })
}

/** Unbinds the router between browser tests. */
export function resetRouteState(): void {
  unsubscribe?.()
  unsubscribe = null
  router = null
  lastOutsideReview = DEFAULT_ROUTE
}
