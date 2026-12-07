/**
 * Lightweight single-process background job queue for podcast generation.
 * Processes one `queued` podcast at a time, persisted in SQLite `podcasts`.
 */

import { rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { PodcastScript } from '@corvus/shared/podcasts'
import { DEFAULT_GEMINI_TTS_MODEL } from './config.ts'
import { stitchPodcastAudio } from './podcast-audio.ts'
import { generatePodcastScript } from './podcast-script.ts'
import { synthesizePodcastChunks, type TtsFetch } from './podcast-tts.ts'
import {
  ensurePodcastDirs,
  getPodcast,
  listQueuedPodcastIds,
  PODCAST_AUDIO_FILENAME,
  type PodcastRow,
  podcastAudioPath,
  podcastTmpDir,
  settleInterruptedPodcasts,
  updatePodcast,
} from './podcasts.ts'
import { resolveNotebookDefault } from './settings.ts'

const DEFAULT_POLL_MS = 2_000

export type PodcastRunner = {
  /** Wakes the queue loop immediately (e.g. after inserting or retrying a job). */
  wake(): void
  /** Cancels a queued or active job; returns true if the job was active or queued. */
  cancel(id: string): Promise<boolean>
  /** Resolves once the active job and drain loop settle. */
  idle(): Promise<void>
  /** Currently running podcast id, or null when idle. */
  running(): string | null
  /** Stops background polling and cancels any running job. */
  close(): Promise<void>
}

export type PodcastRunnerDeps = {
  db: DatabaseSync
  notebooksDir: string
  providers: readonly ChatProvider[]
  getDetectedProviders?: () => ReturnType<typeof detectProvidersFallback>
  geminiApiKey: string | null
  ttsModel?: string
  ffmpegBin?: string
  ffprobeBin?: string
  fetchFn?: TtsFetch
  retryDelayMs?: number
  /** Periodic check (ms) so jobs queued by `corvus mcp` are picked up. 0 disables polling. */
  pollIntervalMs?: number
  generateScriptFn?: typeof generatePodcastScript
  synthesizeChunksFn?: typeof synthesizePodcastChunks
  stitchAudioFn?: typeof stitchPodcastAudio
  log?: (line: string) => void
}

async function detectProvidersFallback(providers: readonly ChatProvider[]) {
  return Promise.all(
    providers.map(async (p) => {
      const d = await p.detect()
      const models = await p.listModels({ probe: false })
      return {
        id: p.id,
        label: p.label,
        available: d.available,
        detail: d.detail,
        models: models.map((m) => ({ id: m.id, label: m.label, note: m.note })),
      }
    }),
  )
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function createPodcastRunner(deps: PodcastRunnerDeps): PodcastRunner {
  const ttsModel = deps.ttsModel ?? DEFAULT_GEMINI_TTS_MODEL
  const generateScript = deps.generateScriptFn ?? generatePodcastScript
  const synthesizeChunks = deps.synthesizeChunksFn ?? synthesizePodcastChunks
  const stitchAudio = deps.stitchAudioFn ?? stitchPodcastAudio
  const log = deps.log ?? (() => {})

  let current: { id: string; controller: AbortController } | null = null
  let drainPromise: Promise<void> | null = null
  let closed = false

  // Recover cleanly from any crash/restart before starting.
  const interrupted = settleInterruptedPodcasts(deps.db)
  if (interrupted > 0) {
    log(`podcasts: marked ${interrupted} interrupted job(s) as failed`)
  }

  async function processOne(podcast: PodcastRow, controller: AbortController): Promise<void> {
    const signal = controller.signal
    const { id, notebookId } = podcast

    try {
      if (!deps.geminiApiKey) {
        throw new Error('GEMINI_API_KEY is not configured')
      }
      const dirs = await ensurePodcastDirs(deps.notebooksDir, notebookId, id)

      // 1. Scripting (reused when retrying a job whose script was already written).
      let script: PodcastScript | null = podcast.script
      if (!script) {
        updatePodcast(deps.db, id, {
          status: 'scripting',
          stageDetail: 'Reading sources and writing script',
          progressDone: 0,
          progressTotal: 0,
          error: null,
        })
        const detected = deps.getDetectedProviders
          ? await deps.getDetectedProviders()
          : await detectProvidersFallback(deps.providers)
        const resolved = resolveNotebookDefault(deps.db, notebookId, detected)
        const provider = resolved
          ? await pickProvider(deps.providers, resolved.choice.provider).catch(() => null)
          : null

        const generated = await generateScript({
          db: deps.db,
          notebookId,
          scope: podcast.scope,
          options: podcast.options,
          provider,
          model: resolved?.choice.model,
          geminiApiKey: deps.geminiApiKey,
          signal,
          log,
          onPerformance: () => {
            if (signal.aborted) return
            updatePodcast(deps.db, id, { stageDetail: 'Rewriting as a conversation' })
          },
        })
        if (signal.aborted) throw new Error('Cancelled')

        script = generated.script
        updatePodcast(deps.db, id, {
          title: podcast.title === 'Audio overview' ? script.title : podcast.title,
          script,
          provenance: generated.provenance,
          model: generated.model,
          ttsModel,
        })
      }

      if (signal.aborted) throw new Error('Cancelled')

      // 2. Synthesizing audio via Gemini multi-speaker TTS.
      updatePodcast(deps.db, id, {
        status: 'synthesizing',
        stageDetail: 'Synthesizing audio',
        progressDone: 0,
        progressTotal: 0,
      })

      const synth = await synthesizeChunks({
        apiKey: deps.geminiApiKey,
        model: ttsModel,
        script,
        options: podcast.options,
        tmpDir: dirs.tmpDir,
        fetchFn: deps.fetchFn,
        retryDelayMs: deps.retryDelayMs,
        signal,
        onProgress: (done, total) => {
          if (signal.aborted) return
          updatePodcast(deps.db, id, {
            status: 'synthesizing',
            stageDetail:
              total > 0 ? `Synthesizing segment ${done} of ${total}` : 'Synthesizing audio',
            progressDone: done,
            progressTotal: total,
          })
        },
      })

      if (signal.aborted) throw new Error('Cancelled')

      // 3. Stitching & mastering with ffmpeg.
      updatePodcast(deps.db, id, {
        status: 'stitching',
        stageDetail: 'Stitching and normalizing audio',
        script: synth.scriptWithTimestamps,
      })

      const outputPath = podcastAudioPath(deps.notebooksDir, notebookId, id, PODCAST_AUDIO_FILENAME)
      const audio = await stitchAudio({
        chunks: synth.chunks,
        outputPath,
        ffmpegBin: deps.ffmpegBin,
        ffprobeBin: deps.ffprobeBin,
        signal,
      })

      // Clean up temporary PCM chunks once final audio is written.
      await rm(podcastTmpDir(deps.notebooksDir, notebookId, id), {
        recursive: true,
        force: true,
      }).catch(() => {})

      const now = new Date().toISOString()
      updatePodcast(deps.db, id, {
        status: 'ready',
        stageDetail: 'Ready',
        audioFile: PODCAST_AUDIO_FILENAME,
        durationSec: audio.durationSec,
        bytes: audio.bytes,
        error: null,
        completedAt: now,
      })
    } catch (err) {
      const row = getPodcast(deps.db, id)
      if (!row) return // Deleted while running
      const cancelled = signal.aborted || row.status === 'cancelled'
      updatePodcast(deps.db, id, {
        status: cancelled ? 'cancelled' : 'failed',
        stageDetail: cancelled ? 'Cancelled' : 'Failed',
        error: cancelled ? 'Cancelled' : errorMessage(err),
      })
    }
  }

  async function drain(): Promise<void> {
    while (!closed) {
      const [nextId] = listQueuedPodcastIds(deps.db)
      if (!nextId) break
      const row = getPodcast(deps.db, nextId)
      if (row?.status !== 'queued') continue
      const controller = new AbortController()
      current = { id: row.id, controller }
      try {
        await processOne(row, controller)
      } finally {
        if (current?.controller === controller) current = null
      }
    }
  }

  function wake(): void {
    if (closed || drainPromise) return
    drainPromise = drain().finally(() => {
      drainPromise = null
      if (!closed && listQueuedPodcastIds(deps.db).length > 0) {
        wake()
      }
    })
  }

  const pollMs = deps.pollIntervalMs ?? DEFAULT_POLL_MS
  const pollTimer =
    pollMs > 0
      ? setInterval(() => {
          if (!closed && !drainPromise && listQueuedPodcastIds(deps.db).length > 0) {
            wake()
          }
        }, pollMs)
      : null
  pollTimer?.unref()

  // Pick up any queued jobs left over from before startup.
  if (listQueuedPodcastIds(deps.db).length > 0) {
    wake()
  }

  return {
    wake,
    running() {
      return current?.id ?? null
    },
    async cancel(id: string) {
      const existing = getPodcast(deps.db, id)
      if (!existing) return false
      if (current?.id === id) {
        updatePodcast(deps.db, id, {
          status: 'cancelled',
          stageDetail: 'Cancelling',
          error: 'Cancelled',
        })
        current.controller.abort()
        await drainPromise?.catch(() => {})
        return true
      }
      if (existing.status === 'queued') {
        updatePodcast(deps.db, id, {
          status: 'cancelled',
          stageDetail: 'Cancelled',
          error: 'Cancelled',
        })
        return true
      }
      return false
    },
    async idle() {
      if (drainPromise) await drainPromise.catch(() => {})
    },
    async close() {
      closed = true
      if (pollTimer) clearInterval(pollTimer)
      current?.controller.abort()
      await drainPromise?.catch(() => {})
    },
  }
}
