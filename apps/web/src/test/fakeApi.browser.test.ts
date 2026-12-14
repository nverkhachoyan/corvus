import { expect, it } from 'vitest'
import { createFakeApi, takeFakeApiRouteProblems } from './fakeApi.ts'

it('reports requests the server has no route for and routes the fake does not handle', async () => {
  const restore = createFakeApi().install()
  try {
    expect((await fetch('/api/notebooks/default/threads')).ok).toBe(true)
    expect(takeFakeApiRouteProblems()).toEqual([])

    await fetch('/api/notebooks/default/sorces')
    await fetch('/api/notebooks/default/books/b/chapters/ch01/splits/propose', { method: 'POST' })
    expect(takeFakeApiRouteProblems()).toEqual([
      'GET /api/notebooks/default/sorces: the server has no such route',
      "GET /api/notebooks/default/sorces: the fake API doesn't handle it",
      "POST /api/notebooks/default/books/b/chapters/ch01/splits/propose: the fake API doesn't handle it",
    ])
    expect(takeFakeApiRouteProblems()).toEqual([])
  } finally {
    restore()
  }
})
