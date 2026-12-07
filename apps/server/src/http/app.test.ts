import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createTestApp } from './app.fixtures.ts'

describe('HTTP composition root (app.ts)', () => {
  it('returns 404 JSON for unknown /api routes', async () => {
    const { db, app } = createTestApp()

    const resGet = await app.request('/api/does-not-exist')
    expect(resGet.status).toBe(404)
    expect(await resGet.json()).toEqual({ error: 'Not found' })

    const resPost = await app.request('/api/does-not-exist', { method: 'POST' })
    expect(resPost.status).toBe(404)
    expect(await resPost.json()).toEqual({ error: 'Not found' })

    db.close()
  })

  it('serves static files and falls back to index.html with webDist configured', async () => {
    const webDist = await tempDir('corvus-web-dist-')
    await writeFile(join(webDist, 'index.html'), '<html><body>SPA App</body></html>')
    await writeFile(join(webDist, 'app.js'), 'console.log("app");')

    const { db, app } = createTestApp({ webDist })

    const jsRes = await app.request('/app.js')
    expect(jsRes.status).toBe(200)
    expect(await jsRes.text()).toBe('console.log("app");')

    const rootRes = await app.request('/')
    expect(rootRes.status).toBe(200)
    expect(await rootRes.text()).toContain('SPA App')

    const spaRes = await app.request('/chat/some-thread-id')
    expect(spaRes.status).toBe(200)
    expect(await spaRes.text()).toContain('SPA App')

    db.close()
  })

  it('rejects a non-local Host across every mounted route module, static routes, and 404s', async () => {
    const webDist = await tempDir('corvus-host-guard-')
    await writeFile(join(webDist, 'index.html'), '<html><body>SPA</body></html>')
    const { db, app } = createTestApp({ webDist })

    const paths = [
      '/api/notebooks',
      '/api/notebooks/default/sources',
      '/api/notebooks/default/annotations',
      '/api/notebooks/default/books/demo/flags',
      '/api/notebooks/default/books/demo',
      '/api/notebooks/default/threads',
      '/api/notebooks/default/artifacts',
      '/api/does-not-exist',
      '/',
    ]
    for (const path of paths) {
      const res = await app.request(`http://evil.example:4321${path}`)
      expect(res.status, path).toBe(403)
    }

    db.close()
  })
})
