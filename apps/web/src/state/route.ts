import { useRouterState } from '@tanstack/react-router'
import type { AppRouter } from '../app/router.tsx'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'review'; artifactId: string }
  /** A guide in the Reader: its contents (`file` null) or one section, at cited lines. */
  | { view: 'read'; guideId: string; file: string | null; lines: LineSpan | null }
  /**
   * A book in the Reader (ADR-0013): a chapter's contents (`section` null) or one section by
   * its slug, at a block or cited lines.
   */
  | {
      view: 'book'
      bookId: string
      chapter: string | null
      section: string | null
      at: BookAt | null
    }

export type LineSpan = { start: number; end: number }

/** Where in a book section to land: a block by its id (`b7f3a2c`) or a line range. */
export type BookAt = { block: string } | { lines: LineSpan }

const DEFAULT_ROUTE: Route = { view: 'chat', threadId: null }

const LINES_SEGMENT = /^L([1-9]\d*)(?:-([1-9]\d*))?$/
const BLOCK_SEGMENT = /^b[0-9a-f]{6,}$/
const CHAPTER_SEGMENT = /^ch\d+$/

export function parseBookAt(segment: string): BookAt | null {
  if (BLOCK_SEGMENT.test(segment)) return { block: segment }
  const lines = parseLines(segment)
  return lines ? { lines } : null
}

function formatBookAt(at: BookAt): string {
  return 'block' in at ? at.block : formatLines(at.lines)
}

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
  if (routeId === `${NB}/read/$bookId/{-$chapter}/{-$section}/{-$at}` && params.bookId) {
    return readRoute(params.bookId, params.chapter, params.section, params.at)
  }
  if (routeId === `${NB}/chat/{-$threadId}`) {
    return { view: 'chat', threadId: params.threadId ?? null }
  }
  return DEFAULT_ROUTE
}

/**
 * A book and a guide share the Reader's URL until guides go (ADR-0013): a book's second segment
 * is a chapter (`ch06`), a guide's is a section file (`01-groups.md`).
 */
export function readRoute(
  id: string,
  second: string | undefined,
  third: string | undefined,
  fourth: string | undefined,
): Route {
  if (second && CHAPTER_SEGMENT.test(second)) {
    const section = third ?? null
    return {
      view: 'book',
      bookId: id,
      chapter: second,
      section,
      at: section && fourth ? parseBookAt(fourth) : null,
    }
  }
  const file = second ?? null
  return { view: 'read', guideId: id, file, lines: file && third ? parseLines(third) : null }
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
  if (route.view === 'book') {
    let href = `${base}/read/${encodeURIComponent(route.bookId)}`
    if (!route.chapter) return href
    href += `/${encodeURIComponent(route.chapter)}`
    if (!route.section) return href
    href += `/${encodeURIComponent(route.section)}`
    return route.at ? `${href}/${formatBookAt(route.at)}` : href
  }
  if (route.threadId) {
    return `${base}/chat/${encodeURIComponent(route.threadId)}`
  }
  return `${base}/chat`
}

/** The Library panel sits beside Chat and Review, not the Sources page or the Reader. */
export function hasLibraryPanel(route: Route): boolean {
  return route.view !== 'sources' && route.view !== 'read' && route.view !== 'book'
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
        to: '/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}',
        params: {
          notebookId,
          bookId: next.guideId,
          chapter: next.file ?? undefined,
          section: next.file && next.lines ? formatLines(next.lines) : undefined,
        },
        replace,
      })
    case 'book':
      return router.navigate({
        to: '/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}',
        params: {
          notebookId,
          bookId: next.bookId,
          chapter: next.chapter ?? undefined,
          section: (next.chapter && next.section) || undefined,
          at: next.chapter && next.section && next.at ? formatBookAt(next.at) : undefined,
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
