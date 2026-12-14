import { describe, expect, it } from 'vitest'
import { API_ROUTES, matchApiRoute } from './api-routes.ts'

const routes = [
  'GET /api/threads/:id',
  'POST /api/threads/:id/turn',
  'GET /api/books/:id/assets/*',
  'GET /api/settings',
]

describe('matchApiRoute', () => {
  it('matches literal segments and one segment per parameter', () => {
    expect(matchApiRoute('GET', '/api/settings', routes)).toBe('GET /api/settings')
    expect(matchApiRoute('GET', '/api/threads/t%2F1', routes)).toBe('GET /api/threads/:id')
    expect(matchApiRoute('POST', '/api/threads/t1/turn', routes)).toBe('POST /api/threads/:id/turn')
    expect(matchApiRoute('GET', '/api/threads/', routes)).toBeNull()
    expect(matchApiRoute('GET', '/api/threads/t1/extra', routes)).toBeNull()
    expect(matchApiRoute('GET', '/api/thread/t1', routes)).toBeNull()
  })

  it('needs the method to match, and answers HEAD from GET', () => {
    expect(matchApiRoute('POST', '/api/threads/t1', routes)).toBeNull()
    expect(matchApiRoute('post', '/api/threads/t1/turn', routes)).toBe('POST /api/threads/:id/turn')
    expect(matchApiRoute('HEAD', '/api/settings', routes)).toBe('GET /api/settings')
  })

  it('lets a trailing wildcard take one or more segments', () => {
    expect(matchApiRoute('GET', '/api/books/b/assets/img/a.png', routes)).toBe(
      'GET /api/books/:id/assets/*',
    )
    expect(matchApiRoute('GET', '/api/books/b/assets', routes)).toBeNull()
  })

  it('knows the server routes by default', () => {
    expect(API_ROUTES.length).toBeGreaterThan(50)
    expect(matchApiRoute('GET', '/api/notebooks/default/threads')).toBe(
      'GET /api/notebooks/:notebookId/threads',
    )
  })
})
