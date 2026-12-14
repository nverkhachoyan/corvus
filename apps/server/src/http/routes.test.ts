import { rm } from 'node:fs/promises'
import { tempDir } from '@corvus/testing/server'
import { expect, it } from 'vitest'
import { createIngestRunner } from '../ingest/pdf.ts'
import { openMemoryDb } from '../store/db.ts'
import { createTestApp } from './app.fixtures.ts'

const ROUTE_LIST = '../../../../packages/shared/src/api-routes.gen.ts'

function renderRouteList(routes: readonly string[]): string {
  return [
    '// Generated from the server routes by apps/server/src/http/routes.test.ts; run it with -u to',
    '// refresh. The fake API in the web tests fails a test on a request none of these match.',
    'export const API_ROUTES: readonly string[] = [',
    ...routes.map((route) => `  '${route}',`),
    ']',
    '',
  ].join('\n')
}

it('lists every API route in @corvus/shared/api-routes', async () => {
  const dataDir = await tempDir('corvus-routes-')
  try {
    const db = openMemoryDb()
    const runner = createIngestRunner({ db, dataDir, providers: [] })
    const { app } = createTestApp({ db, ingest: { dataDir, runner } })
    const routes = new Set<string>()
    for (const { method, path } of app.routes) {
      // ALL entries are middleware and catch-all 404s, not endpoints.
      if (method !== 'ALL') routes.add(`${method} ${path}`)
    }
    await expect(renderRouteList([...routes].sort())).toMatchFileSnapshot(ROUTE_LIST)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
