import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createPodcastRunner } from './podcast-runner.ts'
import {
  createPodcast,
  DEFAULT_SPEAKERS,
  getPodcast,
  podcastAudioPath,
  podcastTmpDir,
  updatePodcast,
} from './podcasts.ts'
import { openMemoryDb } from './store/index.ts'

describe('podcast-runner', () => {
  it('marks interrupted jobs failed on boot and processes queued jobs end-to-end', async () => {
    const db = openMemoryDb()
    const notebooksDir = await tempDir('corvus-runner-nb-')

    const crashed = createPodcast(db, {
      notebookId: 'default',
      title: 'Crashed Episode',
      scope: {},
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
    })
    updatePodcast(db, crashed.id, { status: 'synthesizing' })

    const queued = createPodcast(db, {
      notebookId: 'default',
      title: 'Audio overview',
      scope: { query: 'virtual memory' },
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
    })

    const runner = createPodcastRunner({
      db,
      notebooksDir,
      providers: [],
      geminiApiKey: 'test-key',
      pollIntervalMs: 0,
      generateScriptFn: async () => ({
        script: {
          title: 'Virtual Memory Explained',
          summary: 'Two hosts unpack paging.',
          chapters: [{ title: 'Paging', turnIndex: 0 }],
          turns: [
            { speaker: 'Host1', text: 'What is a page table?' },
            { speaker: 'Host2', text: 'It maps virtual pages to frames.' },
          ],
        },
        provenance: [{ sourceId: 'book', path: 'ch08.md', version: 'v1' }],
        model: 'test-llm',
      }),
      synthesizeChunksFn: async ({ script, tmpDir, onProgress }) => {
        await onProgress?.(1, 1)
        const chunkPath = join(tmpDir, 'chunk-000.pcm')
        await writeFile(chunkPath, new Uint8Array(100))
        return {
          chunks: [
            {
              index: 0,
              path: chunkPath,
              sampleRate: 24000,
              durationSec: 2.5,
              startTurn: 0,
              endTurn: 2,
              startSec: 0,
              gapAfterSec: 0,
            },
          ],
          scriptWithTimestamps: {
            ...script,
            chapters: [{ title: 'Paging', turnIndex: 0, startSec: 0 }],
          },
        }
      },
      stitchAudioFn: async ({ outputPath }) => {
        await writeFile(outputPath, Buffer.from('mp3-data'))
        return { durationSec: 2.5, bytes: 8 }
      },
    })

    await runner.idle()
    await runner.close()

    const settled = getPodcast(db, crashed.id)
    expect(settled?.status).toBe('failed')
    expect(settled?.error).toBe('Interrupted by server restart')

    const finished = getPodcast(db, queued.id)
    expect(finished?.status).toBe('ready')
    expect(finished?.title).toBe('Virtual Memory Explained')
    expect(finished?.durationSec).toBe(2.5)
    expect(finished?.bytes).toBe(8)
    expect(finished?.model).toBe('test-llm')
    expect(finished?.script?.chapters[0]?.startSec).toBe(0)
    expect(existsSync(podcastAudioPath(notebooksDir, 'default', queued.id))).toBe(true)
    expect(existsSync(podcastTmpDir(notebooksDir, 'default', queued.id))).toBe(false)
    db.close()
  })

  it('reuses existing script on retry and supports cancel', async () => {
    const db = openMemoryDb()
    const notebooksDir = await tempDir('corvus-runner-retry-')

    const pod = createPodcast(db, {
      notebookId: 'default',
      title: 'Existing Script',
      scope: {},
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
    })
    updatePodcast(db, pod.id, {
      status: 'queued',
      script: {
        title: 'Existing Script',
        summary: 'Already written.',
        chapters: [],
        turns: [{ speaker: 'Host1', text: 'Hi' }],
      },
    })

    let scriptCalls = 0
    let cancelResolve: (() => void) | null = null
    const startedSynth = new Promise<void>((resolve) => {
      cancelResolve = resolve
    })

    const runner = createPodcastRunner({
      db,
      notebooksDir,
      providers: [],
      geminiApiKey: 'test-key',
      pollIntervalMs: 0,
      generateScriptFn: async () => {
        scriptCalls += 1
        throw new Error('Should not regenerate script')
      },
      synthesizeChunksFn: async ({ signal }) => {
        cancelResolve?.()
        await new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true })
        })
        throw new Error('unreachable')
      },
    })

    await startedSynth
    expect(await runner.cancel(pod.id)).toBe(true)
    await runner.close()

    expect(scriptCalls).toBe(0)
    const cancelled = getPodcast(db, pod.id)
    expect(cancelled?.status).toBe('cancelled')
    db.close()
  })
})
