import { rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { PodcastScript } from '@corvus/shared/podcasts'
import { DEFAULT_GEMINI_TTS_MODEL } from '../config.ts'
import { resolveBackgroundModel } from '../settings.ts'
import { stitchPodcastAudio } from './audio.ts'
import { generatePodcastScript } from './script.ts'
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
} from './store.ts'
import { synthesizePodcastChunks, type TtsFetch } from './tts.ts'

const DEFAULT_POLL_MS = 2_000

export type PodcastRunner = {
  wake(): void
  cancel(id: string): Promise<boolean>
  cancelNotebook(notebookId: string): Promise<void>
  idle(): Promise<void>
  running(): string | null
  close(): Promise<void>
}

type PodcastRunnerDeps = {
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
  // Polls for jobs queued out-of-process (e.g. by `corvus mcp`); 0 disables polling.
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

  let current: {
    id: string
    notebookId: string
    controller: AbortController
    done: Promise<void>
  } | null = null
  let drainPromise: Promise<void> | null = null
  let closed = false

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
        const resolved = resolveBackgroundModel(deps.db, notebookId, detected)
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
      if (!row) return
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
      const done = processOne(row, controller)
      current = { id: row.id, notebookId: row.notebookId, controller, done }
      try {
        await done
      } finally {
        if (current?.controller === controller) current = null
      }
    }
  }

  function markCancelled(id: string, stageDetail: string): void {
    updatePodcast(deps.db, id, { status: 'cancelled', stageDetail, error: 'Cancelled' })
  }

  // Waits for the running podcast only; the drain carries on with the rest of the queue.
  async function stopCurrent(): Promise<void> {
    const running = current
    if (!running) return
    running.controller.abort()
    await running.done.catch(() => {})
  }

  async function drainAndRewake(): Promise<void> {
    try {
      await drain()
    } finally {
      drainPromise = null
    }
    if (!closed && listQueuedPodcastIds(deps.db).length > 0) wake()
  }

  // Background work: a rejection here would end the whole server process.
  function wake(): void {
    if (closed || drainPromise !== null) return
    drainPromise = drainAndRewake().catch((err: unknown) => {
      log(`podcasts: queue stopped: ${errorMessage(err)}`)
    })
  }

  const pollMs = deps.pollIntervalMs ?? DEFAULT_POLL_MS
  const pollTimer =
    pollMs > 0
      ? setInterval(() => {
          if (!closed && drainPromise === null && listQueuedPodcastIds(deps.db).length > 0) {
            wake()
          }
        }, pollMs)
      : null
  pollTimer?.unref()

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
        markCancelled(id, 'Cancelling')
        await stopCurrent()
        return true
      }
      if (existing.status === 'queued') {
        markCancelled(id, 'Cancelled')
        return true
      }
      return false
    },
    async cancelNotebook(notebookId: string) {
      for (const id of listQueuedPodcastIds(deps.db)) {
        if (getPodcast(deps.db, id)?.notebookId === notebookId) markCancelled(id, 'Cancelled')
      }
      if (current?.notebookId === notebookId) {
        markCancelled(current.id, 'Cancelling')
        await stopCurrent()
      }
    },
    async idle() {
      if (drainPromise !== null) await drainPromise.catch(() => {})
    },
    async close() {
      closed = true
      if (pollTimer) clearInterval(pollTimer)
      current?.controller.abort()
      await drainPromise?.catch(() => {})
    },
  }
}
