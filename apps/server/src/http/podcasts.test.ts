import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StatusDto } from '@corvus/shared/notebooks'
import type { PodcastDto, PodcastSummaryDto } from '@corvus/shared/podcasts'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createPodcastRunner } from '../podcasts/runner.ts'
import { openMemoryDb } from '../store/index.ts'
import { createApp } from './app.ts'

describe('HTTP podcast routes', () => {
  it('enqueues, reports status, serves Range 206 audio, retries, and deletes', async () => {
    const db = openMemoryDb()
    const notebooksDir = await tempDir('corvus-http-podcasts-')
    let shouldFail = true

    const runner = createPodcastRunner({
      db,
      notebooksDir,
      providers: [],
      geminiApiKey: 'test-key',
      pollIntervalMs: 0,
      generateScriptFn: async () => ({
        script: {
          title: 'Filesystems Episode',
          summary: 'Overview of ext2.',
          chapters: [{ title: 'Inodes', turnIndex: 0 }],
          turns: [{ speaker: 'Host1', text: 'Inodes store metadata.' }],
        },
        provenance: [],
        model: 'fake-model',
      }),
      synthesizeChunksFn: async ({ script, tmpDir }) => {
        if (shouldFail) throw new Error('Simulated TTS outage')
        const p = join(tmpDir, 'chunk-000.pcm')
        await writeFile(p, new Uint8Array(100))
        return {
          chunks: [
            {
              index: 0,
              path: p,
              sampleRate: 24000,
              durationSec: 1.5,
              startTurn: 0,
              endTurn: 1,
              startSec: 0,
              gapAfterSec: 0,
            },
          ],
          scriptWithTimestamps: {
            ...script,
            chapters: [{ title: 'Inodes', turnIndex: 0, startSec: 0 }],
          },
        }
      },
      stitchAudioFn: async ({ outputPath }) => {
        const bytes = Buffer.from('0123456789ABCDEF')
        await writeFile(outputPath, bytes)
        return { durationSec: 1.5, bytes: bytes.byteLength }
      },
    })

    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
      notebooksDir,
      podcast: {
        runner,
        capability: async () => ({ available: true, reason: null }),
        ttsModel: 'gemini-2.5-flash-preview-tts',
      },
    })

    try {
      const statusRes = await app.request('http://localhost/api/notebooks/default/status')
      expect(statusRes.status).toBe(200)
      const status = (await statusRes.json()) as StatusDto
      expect(status.capabilities?.podcast).toEqual({ available: true, reason: null })

      const createRes = await app.request('http://localhost/api/notebooks/default/podcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: { query: 'ext2' },
          length: 'short',
          voices: ['Kore', 'Puck'],
        }),
      })
      expect(createRes.status).toBe(202)
      const created = (await createRes.json()) as PodcastDto

      await runner.idle()
      const failedRes = await app.request(`http://localhost/api/podcasts/${created.id}`)
      const failed = (await failedRes.json()) as PodcastDto
      expect(failed.status).toBe('failed')
      expect(failed.error).toContain('Simulated TTS outage')
      expect(failed.script?.title).toBe('Filesystems Episode')

      // Retry should reuse cached script and succeed.
      shouldFail = false
      const retryRes = await app.request(`http://localhost/api/podcasts/${created.id}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(retryRes.status).toBe(202)
      await runner.idle()

      const readyRes = await app.request(`http://localhost/api/podcasts/${created.id}`)
      const ready = (await readyRes.json()) as PodcastDto
      expect(ready.status).toBe('ready')
      expect(ready.audioUrl).toBe(`/api/podcasts/${created.id}/audio`)

      const listRes = await app.request('http://localhost/api/notebooks/default/podcasts')
      const list = (await listRes.json()) as PodcastSummaryDto[]
      expect(list).toHaveLength(1)
      expect(list[0]?.id).toBe(created.id)

      // Byte-range audio streaming (HTTP 206).
      const rangeRes = await app.request(`http://localhost/api/podcasts/${created.id}/audio`, {
        headers: { Range: 'bytes=0-3' },
      })
      expect(rangeRes.status).toBe(206)
      expect(rangeRes.headers.get('content-range')).toBe('bytes 0-3/16')
      expect(await rangeRes.text()).toBe('0123')

      const badRangeRes = await app.request(`http://localhost/api/podcasts/${created.id}/audio`, {
        headers: { Range: 'bytes=999-1000' },
      })
      expect(badRangeRes.status).toBe(416)

      const dlRes = await app.request(
        `http://localhost/api/podcasts/${created.id}/audio?download=1`,
      )
      expect(dlRes.status).toBe(200)
      expect(dlRes.headers.get('content-disposition')).toContain('filesystems-episode.mp3')

      const delRes = await app.request(`http://localhost/api/podcasts/${created.id}`, {
        method: 'DELETE',
      })
      expect(delRes.status).toBe(200)
      const afterDel = await app.request(`http://localhost/api/podcasts/${created.id}`)
      expect(afterDel.status).toBe(404)
    } finally {
      await runner.close()
      db.close()
    }
  })

  it('returns 503 on create when capability is unavailable', async () => {
    const db = openMemoryDb()
    const app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })
    const res = await app.request('http://localhost/api/notebooks/default/podcasts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: { query: 'test' } }),
    })
    expect(res.status).toBe(503)
    db.close()
  })
})
