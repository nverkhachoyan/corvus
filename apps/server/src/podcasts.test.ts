import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  createPodcast,
  createPodcastCapabilityChecker,
  DEFAULT_SPEAKERS,
  deletePodcast,
  ensurePodcastDirs,
  getPodcast,
  listPodcasts,
  listQueuedPodcastIds,
  podcastAudioPath,
  podcastDirFor,
  removePodcastFiles,
  settleInterruptedPodcasts,
  toPodcastDto,
  updatePodcast,
} from './podcasts.ts'
import { openMemoryDb } from './store/index.ts'

describe('podcasts persistence & capability checks', () => {
  it('creates, lists, updates, settles interrupted jobs, and deletes podcasts', () => {
    const db = openMemoryDb()
    const created = createPodcast(db, {
      notebookId: 'default',
      title: '  Chapter 6 overview  ',
      scope: { refs: ['book:ch06/01.md'] },
      options: { length: 'standard', speakers: DEFAULT_SPEAKERS },
      ttsModel: 'gemini-2.5-flash-preview-tts',
    })
    expect(created.title).toBe('Chapter 6 overview')
    expect(created.status).toBe('queued')
    expect(listQueuedPodcastIds(db)).toEqual([created.id])

    const updated = updatePodcast(db, created.id, {
      status: 'synthesizing',
      stageDetail: 'Synthesizing part 1 of 3',
      progressDone: 1,
      progressTotal: 3,
      model: 'claude-sonnet',
    })
    expect(updated?.status).toBe('synthesizing')
    expect(updated?.progressDone).toBe(1)
    expect(listQueuedPodcastIds(db)).toEqual([])

    expect(settleInterruptedPodcasts(db)).toBe(1)
    const settled = getPodcast(db, created.id)
    expect(settled?.status).toBe('failed')
    expect(settled?.error).toBe('Interrupted by server restart')

    expect(listPodcasts(db, 'default').map((p) => p.id)).toEqual([created.id])

    expect(settled).not.toBeNull()
    if (!settled) throw new Error('Expected settled podcast')
    const dto = toPodcastDto(settled, [], 0)
    expect(dto.audioUrl).toBeNull()

    expect(deletePodcast(db, created.id)).toBe(true)
    expect(getPodcast(db, created.id)).toBeNull()
    db.close()
  })

  it('guards podcast paths and cleans up directories', async () => {
    const dir = await tempDir('corvus-podcasts-dir-')
    expect(() => podcastDirFor(dir, '../evil', 'abc')).toThrow(/Invalid notebook id/)
    expect(() => podcastDirFor(dir, 'default', '../evil')).toThrow(/Invalid podcast id/)
    expect(() => podcastAudioPath(dir, 'default', 'pod-1', '../other.mp3')).toThrow(
      /Invalid podcast audio file/,
    )

    const dirs = await ensurePodcastDirs(dir, 'default', 'pod-1')
    expect(existsSync(dirs.tmpDir)).toBe(true)
    await writeFile(join(dirs.dir, 'audio.mp3'), 'mp3')
    await removePodcastFiles(dir, 'default', 'pod-1')
    expect(existsSync(dirs.dir)).toBe(false)
    await mkdir(dirs.dir, { recursive: true })
  })

  it('checks geminiApiKey and ffmpeg availability', async () => {
    const noKey = createPodcastCapabilityChecker({
      geminiApiKey: null,
      detectFfmpegFn: async () => true,
    })
    expect(await noKey()).toEqual({
      available: false,
      reason: 'Set GEMINI_API_KEY in .env to enable Gemini multi-speaker podcast generation.',
    })

    const noFfmpeg = createPodcastCapabilityChecker({
      geminiApiKey: 'key',
      detectFfmpegFn: async () => false,
    })
    expect(await noFfmpeg()).toEqual({
      available: false,
      reason: 'Install ffmpeg on PATH (or set CORVUS_FFMPEG_BIN) to stitch podcast audio.',
    })

    const ready = createPodcastCapabilityChecker({
      geminiApiKey: 'key',
      detectFfmpegFn: async () => true,
    })
    expect(await ready()).toEqual({ available: true, reason: null })
  })
})
