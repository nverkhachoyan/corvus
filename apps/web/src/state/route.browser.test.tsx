import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { type AppRouter, createAppRouter } from '../app/router.tsx'
import {
  bindRouter,
  formatRoute,
  getReturnFromReview,
  getRoute,
  leaveReview,
  navigate,
} from './route.ts'

// Drives the real route tree without rendering it; the views are never mounted.
async function routerAt(path: string): Promise<AppRouter> {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  unbind = bindRouter(router)
  await router.load()
  return router
}

let unbind: (() => void) | null = null

afterEach(() => {
  unbind?.()
  unbind = null
})

describe('the app router', () => {
  it('opens links made before the router', async () => {
    await routerAt('/chat/a%20b/')
    expect(getRoute()).toEqual({ view: 'chat', threadId: 'a b' })

    await routerAt('/read/ch06-guide/04-groups.md/L12-20')
    expect(getRoute()).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: '04-groups.md',
      lines: { start: 12, end: 20 },
    })
  })

  it('sends the root, unknown paths and an empty review to a new chat', async () => {
    for (const path of ['/', '/library', '/review/']) {
      const router = await routerAt(path)
      expect(router.state.location.pathname).toBe('/chat')
      expect(getRoute()).toEqual({ view: 'chat', threadId: null })
    }
  })

  it('builds the same URLs formatRoute does', async () => {
    const router = await routerAt('/chat')
    const routes = [
      { view: 'chat', threadId: 'x/y z' },
      { view: 'sources' },
      { view: 'review', artifactId: 'q1' },
      { view: 'read', guideId: 'g', file: 'dir/a.md', lines: { start: 3, end: 8 } },
    ] as const
    for (const route of routes) {
      await navigate(route)
      expect(`#${router.state.location.href}`).toBe(formatRoute(route))
      expect(getRoute()).toEqual(route)
    }
  })

  it('remembers where Review should return to', async () => {
    await routerAt('/chat')
    await navigate({ view: 'chat', threadId: 't42' })
    await navigate({ view: 'review', artifactId: 'q9' })
    expect(getRoute()).toEqual({ view: 'review', artifactId: 'q9' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    // Moving to another review item preserves the pre-review chat destination.
    await navigate({ view: 'review', artifactId: 'd3' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    await leaveReview()
    expect(getRoute()).toEqual({ view: 'chat', threadId: 't42' })
  })
})
