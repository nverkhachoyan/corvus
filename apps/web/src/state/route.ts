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

const NB = '/n/$notebookId'

/** The view a matched route inside a notebook shows. Params arrive decoded from the router. */
export function routeFromMatch(
  routeId: string,
  params: Readonly<Record<string, string | undefined>>,
): Route {
  if (routeId === `${NB}/sources`) return { view: 'sources' }
  if (routeId === `${NB}/review/$artifactId` && params.artifactId) {
    return { view: 'review', artifactId: params.artifactId }
  }
  if (routeId === `${NB}/read/$guideId/{-$file}/{-$lines}` && params.guideId) {
    const file = params.file ?? null
    return {
      view: 'read',
      guideId: params.guideId,
      file,
      lines: file && params.lines ? parseLines(params.lines) : null,
    }
  }
  if (routeId === `${NB}/chat/{-$threadId}`) {
    return { view: 'chat', threadId: params.threadId ?? null }
  }
  return DEFAULT_ROUTE
}

/** The href of a view in a notebook. */
export function formatRoute(route: Route, notebookId: string): string {
  const base = `#/n/${encodeURIComponent(notebookId)}`
  if (route.view === 'sources') {
    return `${base}/sources`
  }
  if (route.view === 'review') {
    return `${base}/review/${encodeURIComponent(route.artifactId)}`
  }
  if (route.view === 'read') {
    const guide = `${base}/read/${encodeURIComponent(route.guideId)}`
    if (!route.file) return guide
    const lines = route.lines ? `/${formatLines(route.lines)}` : ''
    return `${guide}/${encodeURIComponent(route.file)}${lines}`
  }
  if (route.threadId) {
    return `${base}/chat/${encodeURIComponent(route.threadId)}`
  }
  return `${base}/chat`
}

/** The Library panel sits beside Chat and Review, not the Sources page or the Reader. */
export function hasLibraryPanel(route: Route): boolean {
  return route.view !== 'sources' && route.view !== 'read'
}

let router: AppRouter | null = null
let unsubscribe: (() => void) | null = null
/** Where leaving Review goes back to, in the notebook it was seen in. */
let lastOutsideReview: { notebookId: string; route: Route } | null = null

type RouterState = AppRouter['state']

function leafOf(state: RouterState) {
  return state.matches.at(-1)
}

function routeFromState(state: RouterState): Route {
  const leaf = leafOf(state)
  return leaf ? routeFromMatch(leaf.routeId, leaf.params) : DEFAULT_ROUTE
}

function notebookFromState(state: RouterState): string | null {
  const leaf = leafOf(state)
  return leaf && 'notebookId' in leaf.params ? leaf.params.notebookId : null
}

function rememberOutsideReview(state: RouterState): void {
  const notebookId = notebookFromState(state)
  if (notebookId === null) return
  const route = routeFromState(state)
  if (route.view !== 'review') lastOutsideReview = { notebookId, route }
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

/** The open notebook, or null on the home page. */
export function getNotebookId(): string | null {
  return router ? notebookFromState(router.state) : null
}

export function getReturnFromReview(): Route {
  const notebookId = getNotebookId()
  return lastOutsideReview && lastOutsideReview.notebookId === notebookId
    ? lastOutsideReview.route
    : DEFAULT_ROUTE
}

/** Opens a view in the current notebook; does nothing outside one. */
export function navigate(next: Route, options?: { replace?: boolean }): Promise<void> {
  const notebookId = getNotebookId()
  if (!router || notebookId === null) return Promise.resolve()
  const replace = options?.replace
  switch (next.view) {
    case 'chat':
      return router.navigate({
        to: '/n/$notebookId/chat/{-$threadId}',
        params: { notebookId, threadId: next.threadId ?? undefined },
        replace,
      })
    case 'sources':
      return router.navigate({ to: '/n/$notebookId/sources', params: { notebookId }, replace })
    case 'review':
      return router.navigate({
        to: '/n/$notebookId/review/$artifactId',
        params: { notebookId, artifactId: next.artifactId },
        replace,
      })
    case 'read':
      return router.navigate({
        to: '/n/$notebookId/read/$guideId/{-$file}/{-$lines}',
        params: {
          notebookId,
          guideId: next.guideId,
          file: next.file ?? undefined,
          lines: next.file && next.lines ? formatLines(next.lines) : undefined,
        },
        replace,
      })
  }
}

/** Opens a notebook at a new chat. */
export function openNotebook(notebookId: string): Promise<void> {
  if (!router) return Promise.resolve()
  return router.navigate({ to: '/n/$notebookId/chat/{-$threadId}', params: { notebookId } })
}

export function goHome(): Promise<void> {
  return router ? router.navigate({ to: '/' }) : Promise.resolve()
}

export function leaveReview(): Promise<void> {
  return navigate(getReturnFromReview())
}

export function useRoute(): Route {
  return useRouterState({ select: routeFromState, structuralSharing: true })
}

/** The open notebook's id; empty on the home page, where nothing notebook-wide is fetched. */
export function useNotebookId(): string {
  return useRouterState({ select: (state) => notebookFromState(state) ?? '' })
}

/** Unbinds the router between browser tests. */
export function resetRouteState(): void {
  unsubscribe?.()
  unsubscribe = null
  router = null
  lastOutsideReview = null
}
