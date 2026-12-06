import { useRouterState } from '@tanstack/react-router'
import type { AppRouter } from '../app/router.tsx'

export type Route =
  | { view: 'chat'; threadId: string | null }
  | { view: 'sources' }
  | { view: 'review'; artifactId: string }
  | { view: 'podcast'; podcastId: string }
  | { view: 'due' }
  /** A book from a PDF in the making: an ingest job's chapters, progress and add. */
  | { view: 'pdf'; jobId: string }
  /**
   * A book in the Reader: a chapter's contents (`section` null; no chapter opens the
   * first) or one section by its slug, at a block or cited lines.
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
  if (routeId === `${NB}/books/new/$jobId` && params.jobId) {
    return { view: 'pdf', jobId: params.jobId }
  }
  if (routeId === `${NB}/review/due`) {
    return { view: 'due' }
  }
  if (routeId === `${NB}/review/$artifactId` && params.artifactId) {
    return { view: 'review', artifactId: params.artifactId }
  }
  if (routeId === `${NB}/podcast/$podcastId` && params.podcastId) {
    return { view: 'podcast', podcastId: params.podcastId }
  }
  if (routeId === `${NB}/read/$bookId/{-$chapter}/{-$section}/{-$at}` && params.bookId) {
    return bookRoute(params.bookId, params.chapter, params.section, params.at)
  }
  if (routeId === `${NB}/chat/{-$threadId}`) {
    return { view: 'chat', threadId: params.threadId ?? null }
  }
  return DEFAULT_ROUTE
}

/** The Reader's route from its URL segments: a book, a chapter, a section slug and an anchor. */
export function bookRoute(
  bookId: string,
  chapter: string | undefined,
  section: string | undefined,
  at: string | undefined,
): Route {
  return {
    view: 'book',
    bookId,
    chapter: chapter ?? null,
    section: (chapter && section) || null,
    at: chapter && section && at ? parseBookAt(at) : null,
  }
}

/** The href of a view in a notebook. */
export function formatRoute(route: Route, notebookId: string): string {
  const base = `#/n/${encodeURIComponent(notebookId)}`
  if (route.view === 'sources') {
    return `${base}/sources`
  }
  if (route.view === 'due') {
    return `${base}/review/due`
  }
  if (route.view === 'review') {
    return `${base}/review/${encodeURIComponent(route.artifactId)}`
  }
  if (route.view === 'podcast') {
    return `${base}/podcast/${encodeURIComponent(route.podcastId)}`
  }
  if (route.view === 'pdf') {
    return `${base}/books/new/${encodeURIComponent(route.jobId)}`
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

/**
 * The right panel sits beside Chat (the Library) and beside the Reader and Review (the companion:
 * chat, notes in the Reader, and the Library; M16, M18), not the Sources page or a PDF in the
 * making.
 */
export function hasSidePanel(route: Route): boolean {
  return (
    route.view === 'chat' ||
    route.view === 'review' ||
    route.view === 'podcast' ||
    route.view === 'due' ||
    route.view === 'book'
  )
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
  if (route.view !== 'review' && route.view !== 'due') {
    lastOutsideReview = { notebookId, route }
  }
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

/** Opens a view in the current notebook, or in `notebookId`; does nothing outside one. */
export function navigate(
  next: Route,
  options?: { replace?: boolean; notebookId?: string },
): Promise<void> {
  const notebookId = options?.notebookId ?? getNotebookId()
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
    case 'pdf':
      return router.navigate({
        to: '/n/$notebookId/books/new/$jobId',
        params: { notebookId, jobId: next.jobId },
        replace,
      })
    case 'due':
      return router.navigate({
        to: '/n/$notebookId/review/due',
        params: { notebookId },
        replace,
      })
    case 'review':
      return router.navigate({
        to: '/n/$notebookId/review/$artifactId',
        params: { notebookId, artifactId: next.artifactId },
        replace,
      })
    case 'podcast':
      return router.navigate({
        to: '/n/$notebookId/podcast/$podcastId',
        params: { notebookId, podcastId: next.podcastId },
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
