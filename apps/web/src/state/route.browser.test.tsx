import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { type AppRouter, createAppRouter } from '../app/router.tsx'
import {
  bindRouter,
  formatRoute,
  getNotebookId,
  getReturnFromReview,
  getRoute,
  goHome,
  leaveReview,
  navigate,
  openNotebook,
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
  it('opens the home page at the root and unknown paths outside a notebook', async () => {
    for (const path of ['/', '/n', '/nonsense/deep']) {
      const router = await routerAt(path)
      expect(router.state.location.pathname).toBe('/')
      expect(getNotebookId()).toBeNull()
    }
  })

  it('opens a notebook at a new chat, and its unknown paths there too', async () => {
    for (const path of ['/n/os', '/n/os/', '/n/os/library', '/n/os/review/']) {
      const router = await routerAt(path)
      expect(router.state.location.pathname).toBe('/n/os/chat')
      expect(getNotebookId()).toBe('os')
      expect(getRoute()).toEqual({ view: 'chat', threadId: null })
    }
  })

  it('sends links from before notebooks into the default notebook', async () => {
    await routerAt('/chat/a%20b/')
    expect(getNotebookId()).toBe('default')
    expect(getRoute()).toEqual({ view: 'chat', threadId: 'a b' })

    const read = await routerAt('/read/ch06-guide/04-groups.md/L12-20')
    expect(read.state.location.pathname).toBe('/n/default/read/ch06-guide/04-groups.md/L12-20')
    expect(getRoute()).toEqual({
      view: 'read',
      guideId: 'ch06-guide',
      file: '04-groups.md',
      lines: { start: 12, end: 20 },
    })

    expect((await routerAt('/review/q1')).state.location.pathname).toBe('/n/default/review/q1')
    expect((await routerAt('/sources')).state.location.pathname).toBe('/n/default/sources')
  })

  it('builds the same URLs formatRoute does, inside the open notebook', async () => {
    const router = await routerAt('/n/os/chat')
    const routes = [
      { view: 'chat', threadId: 'x/y z' },
      { view: 'sources' },
      { view: 'review', artifactId: 'q1' },
      { view: 'read', guideId: 'g', file: 'dir/a.md', lines: { start: 3, end: 8 } },
    ] as const
    for (const route of routes) {
      await navigate(route)
      expect(`#${router.state.location.href}`).toBe(formatRoute(route, 'os'))
      expect(getRoute()).toEqual(route)
    }
  })

  it('moves between home and notebooks; navigate does nothing on the home page', async () => {
    const router = await routerAt('/')
    await navigate({ view: 'sources' })
    expect(router.state.location.pathname).toBe('/')

    await openNotebook('os')
    expect(router.state.location.pathname).toBe('/n/os/chat')
    await goHome()
    expect(router.state.location.pathname).toBe('/')
  })

  it('remembers where Review should return to, within one notebook', async () => {
    await routerAt('/n/os/chat')
    await navigate({ view: 'chat', threadId: 't42' })
    await navigate({ view: 'review', artifactId: 'q9' })
    expect(getRoute()).toEqual({ view: 'review', artifactId: 'q9' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    // Moving to another review item preserves the pre-review chat destination.
    await navigate({ view: 'review', artifactId: 'd3' })
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: 't42' })

    await leaveReview()
    expect(getRoute()).toEqual({ view: 'chat', threadId: 't42' })

    // Another notebook's history doesn't leak in.
    await routerAt('/n/other/review/q1')
    expect(getReturnFromReview()).toEqual({ view: 'chat', threadId: null })
  })
})
